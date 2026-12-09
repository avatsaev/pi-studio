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
 */

export const CUSTOM_PROVIDER_API = "openai-completions";
/** The key of a custom provider created without one (local servers: Ollama, LM Studio, vLLM). */
export const NO_KEY_PLACEHOLDER = "none";
export const DEFAULT_MODELS_FETCH_TIMEOUT_MS = 15_000;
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
  logger?: Logger;
}

export class CustomProviderService {
  private readonly runtime: PiAuthRuntime;
  private readonly modelsPath: string;
  private readonly fetchImpl: typeof fetch;
  private readonly fetchTimeoutMs: number;
  private readonly logger: Logger | undefined;
  /** Saves and removals run one at a time: each is a read-modify-write of `models.json`. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(deps: CustomProviderServiceDeps) {
    this.runtime = deps.runtime;
    this.modelsPath = deps.modelsPath;
    this.fetchImpl = deps.fetch ?? fetch;
    this.fetchTimeoutMs = deps.fetchTimeoutMs ?? DEFAULT_MODELS_FETCH_TIMEOUT_MS;
    this.logger = deps.logger;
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
