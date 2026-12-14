import { randomBytes } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import type {
  ProviderAuthInfo,
  ProviderCustomRemoveResult,
  ProviderCustomSaveResult,
} from "@av-pi-studio/protocol";

import type { Logger } from "../../logging/logger.js";
import type { PiAuthRuntime } from "./pi-auth-runtime.js";

/**
 * Custom OpenAI-compatible providers (Settings → Model Providers → Add custom provider).
 *
 * A custom provider is an entry of Pi's `models.json` that Pi does not ship: `api:
 * "openai-completions"`, a `baseUrl` and a `models` list. Pi itself has no model discovery for such
 * an entry, so the daemon fetches `<baseUrl>/models` (OpenAI's list format) when the provider is
 * saved and writes the ids it gets. The API key goes through Pi's own API-key login into
 * `auth.json` (the stored credential wins over `models.json`), never into `models.json`; an
 * endpoint created without a key gets the placeholder key {@link NO_KEY_PLACEHOLDER}, because Pi
 * offers a model only once its provider has a credential.
 *
 * Every other entry and field of `models.json` is kept; a model already listed keeps its own
 * definition (hand-tuned `contextWindow`, `reasoning`, …). Comments are not kept: the file is
 * parsed like Pi parses it ({@link stripJsonComments}) and written back as plain JSON.
 *
 * {@link CustomProviderService.syncEndpoints} keeps the lists current after that (the model picker asks for it
 * when it opens, swe/features/model-list-refresh.md): each endpoint is asked again at most once per
 * {@link ENDPOINT_SYNC_INTERVAL_MS}, one pass at a time, and the file is written only when the endpoint's ids
 * differ from the listed ones, so an unchanged endpoint costs no Pi process. An endpoint that fails keeps its
 * list and is asked again after a pause that doubles up to {@link ENDPOINT_SYNC_MAX_PAUSE_MS}.
 */

export const CUSTOM_PROVIDER_API = "openai-completions";
/** The key of a custom provider created without one (local servers: Ollama, LM Studio, vLLM). */
export const NO_KEY_PLACEHOLDER = "none";
export const DEFAULT_MODELS_FETCH_TIMEOUT_MS = 15_000;
/** Shortest time between two syncs of one endpoint, and the first pause after a failed one. */
export const ENDPOINT_SYNC_INTERVAL_MS = 30_000;
/** Longest pause after repeated failures. */
export const ENDPOINT_SYNC_MAX_PAUSE_MS = 5 * 60_000;
/** A sync holds up the picker's list, so it waits less than a save. */
export const DEFAULT_ENDPOINT_SYNC_TIMEOUT_MS = 5_000;
const MAX_NAME_LENGTH = 80;
const MAX_ID_LENGTH = 48;

type JsonObject = Record<string, unknown>;

export interface FetchedModel {
  id: string;
  name?: string;
  contextWindow?: number;
}

export type FetchModelsResult =
  | { ok: true; models: FetchedModel[] }
  | { ok: false; error: "models_fetch_failed" | "no_models"; message: string };

/** `providers` is the document's `providers` object (`{}` when absent). */
type ReadResult =
  | { ok: true; doc: JsonObject; providers: JsonObject }
  | { ok: false; message: string };

interface CustomProviderEntry extends JsonObject {
  baseUrl: string;
  models: unknown[];
}

/** When an endpoint (provider id and base URL) may be asked again, and its failures in a row. */
interface SyncState {
  nextAt: number;
  failures: number;
}

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Mirrors Pi's `stripJsonComments` (`dist/utils/json.js`, checked at 1.8.0): `//` line comments
 *  and trailing commas go, string literals stay. Re-check on a Pi bump. */
export function stripJsonComments(input: string): string {
  return input
    .replace(/"(?:\\.|[^"\\])*"|\/\/[^\n]*/g, (m) => (m[0] === '"' ? m : ""))
    .replace(/"(?:\\.|[^"\\])*"|,(\s*[}\]])/g, (m, tail: string | undefined) =>
      tail !== undefined ? tail : m[0] === '"' ? m : "",
    );
}

/** A missing file is an empty document; one that is not a JSON object (with an object
 *  `providers`, if any) is unreadable and is never rewritten. */
export async function readModelsJson(path: string): Promise<ReadResult> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (err) {
    if (err instanceof Error && "code" in err && err.code === "ENOENT") {
      return { ok: true, doc: {}, providers: {} };
    }
    return { ok: false, message: errorMessage(err) };
  }
  let doc: unknown;
  try {
    doc = JSON.parse(stripJsonComments(text.replace(/^\uFEFF/, "")));
  } catch (err) {
    return { ok: false, message: errorMessage(err) };
  }
  if (!isObject(doc)) return { ok: false, message: "models.json is not a JSON object" };
  if (doc.providers === undefined) return { ok: true, doc, providers: {} };
  if (!isObject(doc.providers)) {
    return { ok: false, message: "models.json `providers` is not an object" };
  }
  return { ok: true, doc, providers: doc.providers };
}

/** Written beside the target and renamed over it; 0600 because a `models.json` may hold keys. */
async function writeModelsJson(path: string, doc: JsonObject): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = join(dirname(path), `.models.json.${randomBytes(6).toString("hex")}.tmp`);
  try {
    await writeFile(tmp, `${JSON.stringify(doc, null, 2)}\n`, { mode: 0o600 });
    await rename(tmp, path);
  } catch (err) {
    await rm(tmp, { force: true });
    throw err;
  }
}

export function isCustomProviderEntry(
  id: string,
  entry: unknown,
  builtinIds: ReadonlySet<string>,
): entry is CustomProviderEntry {
  return (
    !builtinIds.has(id) &&
    isObject(entry) &&
    entry.api === CUSTOM_PROVIDER_API &&
    typeof entry.baseUrl === "string" &&
    Array.isArray(entry.models) &&
    entry.oauth === undefined
  );
}

/** `My Lab (vLLM)` → `my-lab-vllm`; empty when the name has no letter or digit. */
export function providerIdFromName(name: string): string {
  return name
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_ID_LENGTH)
    .replace(/-+$/, "");
}

/** An `http(s)` URL without trailing slashes, or `undefined`. */
export function normalizeBaseUrl(raw: string): string | undefined {
  const trimmed = raw.trim();
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return undefined;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
  return trimmed.replace(/\/+$/, "");
}

function positiveInteger(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : undefined;
}

/** One entry of an OpenAI-style model list. The context window is read from the fields the common
 *  servers use: `context_length` (OpenRouter, LM Studio), `context_window` (Groq), `max_model_len`
 *  (vLLM). */
function toFetchedModel(item: unknown): FetchedModel | undefined {
  if (!isObject(item) || typeof item.id !== "string" || item.id.trim() === "") return undefined;
  const model: FetchedModel = { id: item.id };
  if (typeof item.name === "string" && item.name.trim() !== "" && item.name !== item.id) {
    model.name = item.name;
  }
  const contextWindow =
    positiveInteger(item.context_length) ??
    positiveInteger(item.context_window) ??
    positiveInteger(item.max_model_len);
  if (contextWindow !== undefined) model.contextWindow = contextWindow;
  return model;
}

/** `GET <baseUrl>/models` with the key as a bearer token. Accepts `{data: [...]}` (OpenAI),
 *  `{models: [...]}` and a bare array; ids are de-duplicated and sorted. */
export async function fetchEndpointModels(
  baseUrl: string,
  apiKey: string | undefined,
  fetchImpl: typeof fetch = fetch,
  timeoutMs: number = DEFAULT_MODELS_FETCH_TIMEOUT_MS,
): Promise<FetchModelsResult> {
  const url = `${baseUrl}/models`;
  const headers: Record<string, string> = { accept: "application/json" };
  if (apiKey) headers.authorization = `Bearer ${apiKey}`;
  let response: Response;
  try {
    response = await fetchImpl(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
  } catch (err) {
    const cause = err instanceof Error ? err.cause : undefined;
    const detail =
      err instanceof Error && err.name === "TimeoutError"
        ? `no answer within ${Math.round(timeoutMs / 1000)} s`
        : cause instanceof Error
          ? cause.message
          : errorMessage(err);
    return { ok: false, error: "models_fetch_failed", message: `GET ${url} failed: ${detail}` };
  }
  if (!response.ok) {
    const auth = response.status === 401 || response.status === 403 ? " (check the API key)" : "";
    return {
      ok: false,
      error: "models_fetch_failed",
      message: `GET ${url} answered HTTP ${response.status}${auth}`,
    };
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return { ok: false, error: "models_fetch_failed", message: `GET ${url} did not answer JSON` };
  }
  const list = Array.isArray(body)
    ? body
    : isObject(body) && Array.isArray(body.data)
      ? body.data
      : isObject(body) && Array.isArray(body.models)
        ? body.models
        : undefined;
  if (!list) {
    return {
      ok: false,
      error: "models_fetch_failed",
      message: `GET ${url} did not answer a model list`,
    };
  }
  const byId = new Map<string, FetchedModel>();
  for (const item of list) {
    const model = toFetchedModel(item);
    if (model && !byId.has(model.id)) byId.set(model.id, model);
  }
  if (byId.size === 0) {
    return { ok: false, error: "no_models", message: `GET ${url} listed no models` };
  }
  const models = [...byId.values()].toSorted((a, b) => a.id.localeCompare(b.id));
  return { ok: true, models };
}

/** The fetched list as `models.json` definitions; a model already defined keeps its definition. */
export function mergeModelDefinitions(existing: unknown, fetched: FetchedModel[]): JsonObject[] {
  const known = new Map<string, JsonObject>();
  if (Array.isArray(existing)) {
    for (const def of existing) {
      if (isObject(def) && typeof def.id === "string") known.set(def.id, def);
    }
  }
  return fetched.map((model) => known.get(model.id) ?? { ...model });
}

/** Whether `fetched` lists exactly the ids `existing` defines, in any order. */
function sameModelIds(existing: unknown[], fetched: FetchedModel[]): boolean {
  const ids = new Set<string>();
  for (const def of existing) if (isObject(def) && typeof def.id === "string") ids.add(def.id);
  return ids.size === fetched.length && fetched.every((model) => ids.has(model.id));
}

export interface CustomProviderSaveInput {
  provider?: string;
  name: string;
  baseUrl: string;
  apiKey?: string;
}

export interface CustomProviderServiceDeps {
  runtime: PiAuthRuntime;
  /** The `models.json` the runtime and every spawned `pi` read. */
  modelsPath: string;
  fetch?: typeof fetch;
  fetchTimeoutMs?: number;
  /** Timeout of one endpoint's fetch in {@link CustomProviderService.syncEndpoints}. */
  syncTimeoutMs?: number;
  logger?: Logger;
  now?: () => number;
}

export class CustomProviderService {
  private readonly runtime: PiAuthRuntime;
  private readonly modelsPath: string;
  private readonly fetchImpl: typeof fetch;
  private readonly fetchTimeoutMs: number;
  private readonly syncTimeoutMs: number;
  private readonly logger: Logger | undefined;
  private readonly now: () => number;
  /** Saves, removals and sync writes run one at a time: each is a read-modify-write of `models.json`. */
  private queue: Promise<unknown> = Promise.resolve();
  /** The sync pass running now; every caller meanwhile waits for it. */
  private syncing: Promise<void> | undefined;
  /** Keyed by `<id>\0<baseUrl>`: a changed URL is a new endpoint. */
  private readonly syncStates = new Map<string, SyncState>();

  constructor(deps: CustomProviderServiceDeps) {
    this.runtime = deps.runtime;
    this.modelsPath = deps.modelsPath;
    this.fetchImpl = deps.fetch ?? fetch;
    this.fetchTimeoutMs = deps.fetchTimeoutMs ?? DEFAULT_MODELS_FETCH_TIMEOUT_MS;
    this.syncTimeoutMs = deps.syncTimeoutMs ?? DEFAULT_ENDPOINT_SYNC_TIMEOUT_MS;
    this.logger = deps.logger;
    this.now = deps.now ?? Date.now;
  }

  /**
   * Brings every custom provider's model list up to date with its endpoint (see the module comment for the
   * throttle). Resolves once the pass is over, with any changed `models.json` written; never rejects.
   */
  syncEndpoints(): Promise<void> {
    this.syncing ??= this.syncPass()
      .catch((err: unknown) => {
        this.logger?.warn({ err: errorMessage(err) }, "provider-auth: endpoint sync failed");
      })
      .finally(() => {
        this.syncing = undefined;
      });
    return this.syncing;
  }

  private async syncPass(): Promise<void> {
    const read = await readModelsJson(this.modelsPath);
    if (!read.ok) return;
    const now = this.now();
    // The shape first: a file with no endpoint never loads Pi's auth runtime for the built-in ids.
    const due = Object.entries(read.providers).filter(
      ([id, entry]) =>
        isCustomProviderEntry(id, entry, new Set()) &&
        (this.syncStates.get(`${id}\0${entry.baseUrl}`)?.nextAt ?? 0) <= now,
    ) as Array<[string, CustomProviderEntry]>;
    if (due.length === 0) return;
    const builtinIds = await this.runtime.builtinProviderIds();
    await Promise.all(
      due
        .filter(([id]) => !builtinIds.has(id))
        .map(([id, entry]) => this.syncEndpoint(id, entry, builtinIds)),
    );
  }

  private async syncEndpoint(
    id: string,
    entry: CustomProviderEntry,
    builtinIds: ReadonlySet<string>,
  ): Promise<void> {
    const key = `${id}\0${entry.baseUrl}`;
    const failures = this.syncStates.get(key)?.failures ?? 0;
    const stored = await this.runtime.resolveApiKey(id).catch(() => undefined);
    const fetched = await fetchEndpointModels(
      entry.baseUrl,
      stored === NO_KEY_PLACEHOLDER ? undefined : stored,
      this.fetchImpl,
      this.syncTimeoutMs,
    );
    if (!fetched.ok) {
      const pauseMs = Math.min(
        ENDPOINT_SYNC_INTERVAL_MS * 2 ** failures,
        ENDPOINT_SYNC_MAX_PAUSE_MS,
      );
      this.syncStates.set(key, { nextAt: this.now() + pauseMs, failures: failures + 1 });
      this.logger?.warn(
        { provider: id, retryInMs: pauseMs, err: fetched.message },
        "provider-auth: endpoint sync failed, keeping the listed models",
      );
      return;
    }
    this.syncStates.set(key, { nextAt: this.now() + ENDPOINT_SYNC_INTERVAL_MS, failures: 0 });
    if (sameModelIds(entry.models, fetched.models)) return;
    await this.enqueue(() => this.applySync(id, entry.baseUrl, fetched.models, builtinIds));
  }

  /** Writes a synced list, unless the entry changed meanwhile (another URL, removed, already current). */
  private async applySync(
    id: string,
    baseUrl: string,
    models: FetchedModel[],
    builtinIds: ReadonlySet<string>,
  ): Promise<void> {
    const read = await readModelsJson(this.modelsPath);
    if (!read.ok) return;
    const entry = read.providers[id];
    if (!isCustomProviderEntry(id, entry, builtinIds) || entry.baseUrl !== baseUrl) return;
    if (sameModelIds(entry.models, models)) return;
    await writeModelsJson(this.modelsPath, {
      ...read.doc,
      providers: {
        ...read.providers,
        [id]: { ...entry, models: mergeModelDefinitions(entry.models, models) },
      },
    });
    this.logger?.info({ provider: id, models: models.length }, "provider-auth: endpoint synced");
    await this.runtime.reloadProvider(id).catch((err: unknown) => {
      this.logger?.warn({ provider: id, err: errorMessage(err) }, "provider-auth: reload");
    });
  }

  /** Adds `customEndpoint` to the rows that are custom providers. A `models.json` that cannot be
   *  read marks nothing (the list itself still answers). */
  async annotate(providers: ProviderAuthInfo[]): Promise<ProviderAuthInfo[]> {
    const read = await readModelsJson(this.modelsPath);
    if (!read.ok) return providers;
    const entries = read.providers;
    let builtinIds: ReadonlySet<string>;
    try {
      builtinIds = await this.runtime.builtinProviderIds();
    } catch {
      return providers;
    }
    return providers.map((info) => {
      const entry = entries[info.id];
      if (!isCustomProviderEntry(info.id, entry, builtinIds)) return info;
      return {
        ...info,
        customEndpoint: { baseUrl: entry.baseUrl, modelCount: entry.models.length },
      };
    });
  }

  save(input: CustomProviderSaveInput): Promise<ProviderCustomSaveResult> {
    return this.enqueue(() => this.saveNow(input));
  }

  remove(providerId: string): Promise<ProviderCustomRemoveResult> {
    return this.enqueue(() => this.removeNow(providerId));
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task);
    this.queue = run.catch(() => {});
    return run;
  }

  private async saveNow(input: CustomProviderSaveInput): Promise<ProviderCustomSaveResult> {
    const name = input.name.trim();
    if (!name || name.length > MAX_NAME_LENGTH) return { ok: false, error: "invalid_name" };
    const baseUrl = normalizeBaseUrl(input.baseUrl);
    if (!baseUrl) {
      return { ok: false, error: "invalid_base_url", message: "Enter an http:// or https:// URL." };
    }
    const apiKey = input.apiKey?.trim() || undefined;

    const read = await readModelsJson(this.modelsPath);
    if (!read.ok) return { ok: false, error: "models_json_unreadable", message: read.message };
    let builtinIds: ReadonlySet<string>;
    try {
      builtinIds = await this.runtime.builtinProviderIds();
    } catch (err) {
      return { ok: false, error: "provider_auth_unavailable", message: errorMessage(err) };
    }
    const entries = read.providers;

    let id: string;
    let previous: CustomProviderEntry | undefined;
    if (input.provider !== undefined) {
      id = input.provider;
      const entry = entries[id];
      if (!isCustomProviderEntry(id, entry, builtinIds)) {
        return { ok: false, error: "unknown_provider" };
      }
      previous = entry;
    } else {
      id = providerIdFromName(name);
      if (!id) return { ok: false, error: "invalid_name" };
      if (builtinIds.has(id) || entries[id] !== undefined) {
        return {
          ok: false,
          error: "provider_exists",
          message: `A provider with the id "${id}" exists; choose another name.`,
        };
      }
    }

    let fetchKey = apiKey;
    if (fetchKey === undefined && previous) {
      fetchKey = await this.runtime.resolveApiKey(id).catch(() => undefined);
    }
    const fetched = await fetchEndpointModels(
      baseUrl,
      fetchKey,
      this.fetchImpl,
      this.fetchTimeoutMs,
    );
    if (!fetched.ok) return { ok: false, error: fetched.error, message: fetched.message };

    const entry: JsonObject = previous
      ? {
          ...previous,
          name,
          baseUrl,
          models: mergeModelDefinitions(previous.models, fetched.models),
        }
      : {
          name,
          baseUrl,
          api: CUSTOM_PROVIDER_API,
          ...(apiKey ? {} : { apiKey: NO_KEY_PLACEHOLDER }),
          models: mergeModelDefinitions(undefined, fetched.models),
        };
    try {
      await writeModelsJson(this.modelsPath, {
        ...read.doc,
        providers: { ...entries, [id]: entry },
      });
    } catch (err) {
      return { ok: false, error: "write_failed", message: errorMessage(err) };
    }
    this.logger?.info(
      { provider: id, models: fetched.models.length, created: previous === undefined },
      "provider-auth: custom provider saved",
    );

    try {
      await this.runtime.reloadProvider(id);
      if (apiKey) await this.runtime.storeApiKey(id, apiKey);
    } catch (err) {
      this.logger?.warn({ provider: id, err: errorMessage(err) }, "provider-auth: key not saved");
      return { ok: false, provider: id, error: "key_not_saved", message: errorMessage(err) };
    }
    return { ok: true, provider: id, models: fetched.models.map((m) => m.id) };
  }

  private async removeNow(providerId: string): Promise<ProviderCustomRemoveResult> {
    const read = await readModelsJson(this.modelsPath);
    if (!read.ok) return { ok: false, error: "models_json_unreadable", message: read.message };
    let builtinIds: ReadonlySet<string>;
    try {
      builtinIds = await this.runtime.builtinProviderIds();
    } catch (err) {
      return { ok: false, error: "provider_auth_unavailable", message: errorMessage(err) };
    }
    const entries = read.providers;
    if (!isCustomProviderEntry(providerId, entries[providerId], builtinIds)) {
      return { ok: false, error: "unknown_provider" };
    }

    // The stored key goes while Pi still knows the provider.
    try {
      await this.runtime.logout(providerId);
    } catch (err) {
      this.logger?.debug({ provider: providerId, err: errorMessage(err) }, "provider-auth: logout");
    }
    const { [providerId]: _removed, ...rest } = entries;
    try {
      await writeModelsJson(this.modelsPath, { ...read.doc, providers: rest });
    } catch (err) {
      return { ok: false, error: "write_failed", message: errorMessage(err) };
    }
    this.logger?.info({ provider: providerId }, "provider-auth: custom provider removed");
    await this.runtime.reloadProvider(providerId).catch((err: unknown) => {
      this.logger?.warn({ provider: providerId, err: errorMessage(err) }, "provider-auth: reload");
    });
    return { ok: true };
  }
}
