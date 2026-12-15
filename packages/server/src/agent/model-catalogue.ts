import { stat } from "node:fs/promises";

import type { Logger } from "../logging/logger.js";
import type { HandlerRegistry } from "../ws/router.js";
import type { AgentManager } from "./agent-manager.js";
import type { AgentClient, AgentModelDefinition, AgentSession } from "./provider-contract.js";

/**
 * Model discovery for the picker (`list_provider_models`) and the new-chat preselect
 * (`resolve_default_model`). A sessionless answer costs a whole Pi process (`pi --mode rpc`
 * plus every configured package), so the daemon owns one catalogue and never lets clients turn
 * requests into processes one for one (incident 2026-12-09: 67 Pi processes in ten minutes on a
 * 4-core NFS login node):
 *
 * - one answer per `(provider, cwd)`, kept while the files it was read from are unchanged
 *   (`inputFiles`: stat of path, inode, mtime, size; no watcher, so it holds on NFS) and until
 *   `invalidate()`;
 * - every request that arrives while a lookup runs waits for that lookup;
 * - a failed lookup is not retried for `CATALOGUE_RETRY_MIN_MS`, doubling to
 *   `CATALOGUE_RETRY_MAX_MS`, unless the files change; meanwhile the last good answer is served,
 *   or the failure when there is none.
 *
 * The Pi client additionally runs one sessionless process at a time (`providers/pi/agent.ts`).
 * A live session's own list (`list_provider_models` with the `agentId` of an agent that has a
 * process) is never cached: it is cheap, and it is the only list that agent's `set_model` accepts.
 * Pi reads its files once per process, so before answering from a session the catalogue asks it to
 * read them again (`AgentSession.reloadModels`) when they changed since it last did; the first answer
 * from a session always reloads, since what the process read at spawn is unknown
 * (swe/features/model-list-refresh.md).
 */

export type DefaultModel = { provider?: string; model?: string; thinkingLevel?: string } | null;

/** First pause after a failed lookup. */
export const CATALOGUE_RETRY_MIN_MS = 30_000;
/** Longest pause after repeated failures. */
export const CATALOGUE_RETRY_MAX_MS = 5 * 60_000;

export interface ModelCatalogueDeps {
  resolveClient: (provider: string) => AgentClient;
  /** The files a sessionless answer of `provider` for `cwd` is read from (none: cached until
   *  `invalidate()`). */
  inputFiles: (provider: string, cwd: string | undefined) => readonly string[];
  logger?: Pick<Logger, "warn">;
  now?: () => number;
}

interface Answer<T> {
  value: T;
  fingerprint: string;
  generation: number;
}

interface Failure {
  error: unknown;
  fingerprint: string;
  generation: number;
  retryAt: number;
  delayMs: number;
}

interface Entry<T> {
  answer?: Answer<T>;
  failure?: Failure;
  loading?: Promise<T>;
}

/** What a live session last read: the input files' fingerprint at its last reload. */
interface SessionFiles {
  fingerprint?: string;
  reloading?: Promise<void>;
}

/** `ino:mtimeMs:size` per file, `-` for one that is missing or unreadable. */
async function fingerprintOf(paths: readonly string[]): Promise<string> {
  const parts = await Promise.all(
    paths.map((path) =>
      stat(path).then(
        (s) => `${s.ino}:${s.mtimeMs}:${s.size}`,
        () => "-",
      ),
    ),
  );
  return parts.join("|");
}

export class ModelCatalogue {
  private readonly models = new Map<string, Entry<AgentModelDefinition[]>>();
  private readonly defaults = new Map<string, Entry<DefaultModel>>();
  private readonly sessions = new WeakMap<AgentSession, SessionFiles>();
  /** Bumped by `invalidate()`: an answer or failure of an older generation is out of date. */
  private generation = 0;
  private readonly now: () => number;

  constructor(private readonly deps: ModelCatalogueDeps) {
    this.now = deps.now ?? Date.now;
  }

  /** The models `provider` offers: from `session`'s own process when given (re-read first when its
   *  files changed; `cwd` is the session's), else the catalogue. */
  async listModels(
    provider: string,
    opts?: { cwd?: string; session?: AgentSession },
  ): Promise<AgentModelDefinition[]> {
    const session = opts?.session;
    const cwd = opts?.cwd;
    if (session) {
      await this.reloadIfChanged(provider, cwd, session);
      return this.deps.resolveClient(provider).listModels({ session });
    }
    return this.lookup(this.models, "models", provider, cwd, (client) =>
      client.listModels(cwd ? { cwd } : undefined),
    );
  }

  /** The model a new session with no override would run on (`AgentClient.resolveDefaultModel`). */
  defaultModel(provider: string, cwd?: string): Promise<DefaultModel> {
    return this.lookup(this.defaults, "default model", provider, cwd, (client) =>
      client.resolveDefaultModel
        ? client.resolveDefaultModel(cwd ? { cwd } : undefined)
        : Promise.resolve(null),
    );
  }

  /** Forget every answer and failure (kept only as a fallback): the next request looks again.
   *  For changes the input files do not show, such as updated package code. */
  invalidate(): void {
    this.generation += 1;
  }

  /** Asks `session` to re-read its files when they differ from what it last read; one reload per
   *  session at a time. A failed or unsupported reload counts as read: the session keeps its list, and
   *  the next change tries again. Never throws. */
  private async reloadIfChanged(
    provider: string,
    cwd: string | undefined,
    session: AgentSession,
  ): Promise<void> {
    const reload = session.reloadModels?.bind(session);
    if (!reload) return;
    const fingerprint = await fingerprintOf(this.deps.inputFiles(provider, cwd));
    let state = this.sessions.get(session);
    if (!state) {
      state = {};
      this.sessions.set(session, state);
    }
    if (state.reloading) return state.reloading;
    if (state.fingerprint === fingerprint) return;
    const current = state;
    current.reloading = (async () => {
      try {
        await reload();
      } catch (error) {
        this.deps.logger?.warn(
          {
            provider,
            sessionId: session.id,
            err: error instanceof Error ? error.message : String(error),
          },
          "model configuration reload failed",
        );
      } finally {
        current.fingerprint = fingerprint;
        current.reloading = undefined;
      }
    })();
    return current.reloading;
  }

  private async lookup<T>(
    entries: Map<string, Entry<T>>,
    what: string,
    provider: string,
    cwd: string | undefined,
    load: (client: AgentClient) => Promise<T>,
  ): Promise<T> {
    const fingerprint = await fingerprintOf(this.deps.inputFiles(provider, cwd));
    const key = `${provider}\0${cwd ?? ""}`;
    let entry = entries.get(key);
    if (!entry) {
      entry = {};
      entries.set(key, entry);
    }
    const { answer, failure, loading } = entry;
    const generation = this.generation;
    if (answer && answer.generation === generation && answer.fingerprint === fingerprint) {
      return answer.value;
    }
    if (loading) return loading;
    const sameInputs =
      failure && failure.generation === generation && failure.fingerprint === fingerprint;
    if (sameInputs && this.now() < failure.retryAt) {
      if (answer) return answer.value;
      throw failure.error;
    }
    const current = entry;
    const next = (async () => {
      try {
        const value = await load(this.deps.resolveClient(provider));
        current.answer = { value, fingerprint, generation };
        current.failure = undefined;
        return value;
      } catch (error) {
        const delayMs = sameInputs
          ? Math.min(failure.delayMs * 2, CATALOGUE_RETRY_MAX_MS)
          : CATALOGUE_RETRY_MIN_MS;
        current.failure = {
          error,
          fingerprint,
          generation,
          retryAt: this.now() + delayMs,
          delayMs,
        };
        this.deps.logger?.warn(
          {
            provider,
            cwd,
            retryInMs: delayMs,
            servingPrevious: current.answer !== undefined,
            err: error instanceof Error ? error.message : String(error),
          },
          `${what} lookup failed`,
        );
        if (current.answer) return current.answer.value;
        throw error;
      } finally {
        current.loading = undefined;
      }
    })();
    current.loading = next;
    return next;
  }
}

export interface ListProviderModelsResult {
  type: "list_provider_models_response";
  requestId: string;
  provider: string;
  models: AgentModelDefinition[];
}

/**
 * `list_provider_models` (sprint-043) and `resolve_default_model`, registered in both bootstraps.
 * With an `agentId` whose live session belongs to `provider`, the agent's own process answers: Pi
 * loads `models.json` once at spawn, so a fresh process can offer a model this agent's
 * `set_model` then rejects ("Model not found") after the file was edited. Otherwise the catalogue
 * answers.
 */
export function registerModelHandlers(
  registry: HandlerRegistry,
  deps: {
    manager: Pick<AgentManager, "get">;
    catalogue: ModelCatalogue;
    /** Run by a request with `refresh: true` before it lists: brings `provider`'s configuration up to
     *  date with its endpoints (custom providers' `/models`). Throttled by its owner; never throws. */
    syncEndpoints?: (provider: string) => Promise<void>;
  },
): void {
  registry.register("list_provider_models", async (ctx): Promise<ListProviderModelsResult> => {
    const msg = ctx.message;
    const provider = String(msg.provider ?? "pi");
    const cwd = msg.cwd ? String(msg.cwd) : undefined;
    const agentId = typeof msg.agentId === "string" ? msg.agentId : undefined;
    if (msg.refresh === true && deps.syncEndpoints) await deps.syncEndpoints(provider);
    const managed = agentId ? deps.manager.get(agentId) : undefined;
    const live = managed?.session;
    const session = live?.provider === provider ? live : undefined;
    const models = await deps.catalogue.listModels(
      provider,
      session ? { cwd: managed?.record.cwd, session } : { cwd },
    );
    return {
      type: "list_provider_models_response",
      requestId: ctx.requestId ?? "",
      provider,
      models,
    };
  });

  registry.register("resolve_default_model", async (ctx) => {
    const provider = String(ctx.message.provider ?? "pi");
    const cwd = ctx.message.cwd ? String(ctx.message.cwd) : undefined;
    const resolved = await deps.catalogue.defaultModel(provider, cwd);
    return {
      type: "resolve_default_model_response",
      requestId: ctx.requestId ?? "",
      provider,
      model: resolved?.model,
      modelProvider: resolved?.provider,
      thinkingLevel: resolved?.thinkingLevel,
    };
  });
}
