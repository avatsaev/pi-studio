import { EventEmitter } from "node:events";
import { Worker } from "node:worker_threads";

import type {
  AgentForkMessage,
  AgentTodoList,
  ForkSessionOptions,
  ShakeSessionOptions,
  ShakeSessionResult,
} from "../../provider-contract.js";
import type { TimelineRow } from "../../timeline-store.js";
import {
  answerSessionFileRequest,
  errorOfResponse,
  type SessionFileQuery,
  type SessionFileRequest,
  type SessionFileResponse,
} from "./session-file-protocol.js";
import type { ForkedFile } from "./session-fork.js";

/**
 * Build-time define of the single binary build (`scripts/build-binary.mjs`): the worker entry's
 * path inside the executable. Not defined on Node and under tests.
 */
declare const PI_STUDIO_SESSION_WORKER: string | undefined;

/** The worker ends after this long without a request (features/daemon-performance.md § C1). */
export const SESSION_FILE_WORKER_IDLE_MS = 30_000;

/** The part of a worker thread (`node:worker_threads` `Worker`) the reader uses; tests inject fakes. */
export interface SessionFileWorker {
  postMessage(request: SessionFileRequest, transferList: readonly never[]): void;
  on(event: "message", listener: (response: SessionFileResponse) => void): unknown;
  on(event: "error", listener: (error: Error) => void): unknown;
  on(event: "exit", listener: (code: number) => void): unknown;
  terminate(): Promise<unknown>;
  /** A worker that does not keep the process alive; absent on a fake. */
  unref?(): unknown;
}

export interface SessionFileReaderOptions {
  /** Starts a worker; defaults to the real thread (`startSessionFileThread`). */
  spawn?: () => SessionFileWorker;
  /** Idle time before the worker ends; defaults to {@link SESSION_FILE_WORKER_IDLE_MS}. */
  idleMs?: number;
}

/** The worker entry as a `Worker` argument: the executable's embedded file, or the sibling module. */
function workerSpecifier(): string | URL {
  if (typeof PI_STUDIO_SESSION_WORKER === "string") return PI_STUDIO_SESSION_WORKER;
  return new URL("./session-file-worker.js", import.meta.url);
}

/** The real worker thread running `session-file-worker.js`. */
export function startSessionFileThread(): SessionFileWorker {
  const worker = new Worker(workerSpecifier());
  worker.unref();
  return worker;
}

/**
 * A worker that answers on the calling thread, one macrotask later: what unit tests and tools that
 * run from TypeScript sources use, since a worker thread cannot load them.
 */
export function startInlineSessionFileWorker(): SessionFileWorker {
  const emitter = new EventEmitter();
  return {
    postMessage: (request, _transferList) => {
      setImmediate(() => {
        void answerSessionFileRequest(request).then((response) =>
          emitter.emit("message", response),
        );
      });
    },
    on: (event: string, listener: (...args: never[]) => void) =>
      emitter.on(event, listener as (...args: unknown[]) => void),
    terminate: () => Promise.resolve(0),
  } as SessionFileWorker;
}

interface Waiter {
  resolve: (response: SessionFileResponse) => void;
  reject: (error: Error) => void;
}

/**
 * Parses Pi's session files in one worker thread so the daemon's event loop is not blocked while a
 * big file is read (features/daemon-performance.md § C1). One reader per daemon.
 *
 *  - The worker starts on the first request and ends after {@link SESSION_FILE_WORKER_IDLE_MS}
 *    without work, and at {@link close}.
 *  - Reads of the same kind and file that arrive while one is in flight share its result; a fork or
 *    shake writes a file and is never shared.
 *  - A worker that dies rejects what it had in flight; the next request starts a new one.
 *
 * `readRows` resolves `[]` for a missing or damaged file; `readTodos` resolves an empty list for a
 * missing file and rejects for a damaged or unreadable one, as do `readForkMessages` and
 * `forkSession`.
 */
export class SessionFileReader {
  private readonly spawn: () => SessionFileWorker;
  private readonly idleMs: number;
  private worker: SessionFileWorker | undefined;
  private idleTimer: ReturnType<typeof setTimeout> | undefined;
  private nextId = 1;
  private closed = false;
  private readonly waiting = new Map<number, Waiter>();
  private readonly shared = new Map<string, Promise<unknown>>();

  constructor(options: SessionFileReaderOptions = {}) {
    this.spawn = options.spawn ?? startSessionFileThread;
    this.idleMs = options.idleMs ?? SESSION_FILE_WORKER_IDLE_MS;
  }

  /** Whether a worker thread exists now. */
  get hasWorker(): boolean {
    return this.worker !== undefined;
  }

  /** The rows of the session file's active branch (`hydrateTimelineFromSessionFile`). */
  readRows(file: string): Promise<TimelineRow[]> {
    return this.read({ kind: "rows", file }, (response) =>
      response.ok && response.kind === "rows" ? response.rows : [],
    );
  }

  /** The todo list of the session file (`readTodosFromSessionFile`). */
  readTodos(file: string): Promise<AgentTodoList> {
    return this.read({ kind: "todos", file }, (response) =>
      response.ok && response.kind === "todos" ? response.todos : { tasks: [], truncated: false },
    );
  }

  /** The user messages of the session file's active branch (`forkMessagesFromSessionFile`). */
  readForkMessages(file: string): Promise<AgentForkMessage[]> {
    return this.read({ kind: "fork_messages", file }, (response) =>
      response.ok && response.kind === "fork_messages" ? response.messages : [],
    );
  }

  /** Branch the session file before the user message `entryId` (`forkSessionFile`). */
  async forkSession(file: string, entryId: string, opts: ForkSessionOptions): Promise<ForkedFile> {
    const response = await this.send({
      kind: "fork",
      file,
      entryId,
      cwd: opts.cwd,
      title: opts.title,
    });
    if (!response.ok || response.kind !== "fork") throw new Error("unexpected session file answer");
    return response.forked;
  }

  /** Shake the session file (`shakeSessionFile`); a write, never shared. */
  async shakeSession(file: string, opts: ShakeSessionOptions): Promise<ShakeSessionResult> {
    const response = await this.send({ kind: "shake", file, ...opts });
    if (!response.ok || response.kind !== "shake")
      throw new Error("unexpected session file answer");
    return response.shaken;
  }

  /** Ends the worker and refuses every later request; what was in flight rejects. */
  async close(): Promise<void> {
    this.closed = true;
    const ended = this.endWorker();
    this.failAll(new Error("the session file reader is closed"));
    await ended;
  }

  private read<T>(query: SessionFileQuery, pick: (response: SessionFileResponse) => T): Promise<T> {
    const key = `${query.kind}\0${query.file}`;
    const inFlight = this.shared.get(key);
    if (inFlight) return inFlight as Promise<T>;
    const result = this.send(query)
      .then(pick)
      .finally(() => this.shared.delete(key));
    this.shared.set(key, result);
    return result;
  }

  private send(query: SessionFileQuery): Promise<SessionFileResponse> {
    if (this.closed) return Promise.reject(new Error("the session file reader is closed"));
    return new Promise((resolve, reject) => {
      let worker: SessionFileWorker;
      try {
        worker = this.ensureWorker();
      } catch (err) {
        reject(err instanceof Error ? err : new Error(String(err)));
        return;
      }
      clearTimeout(this.idleTimer);
      const id = this.nextId++;
      this.waiting.set(id, { resolve, reject });
      try {
        // The empty transfer list is `postMessage`'s second parameter (the lint rule for the web
        // API's `targetOrigin` also wants one here).
        worker.postMessage({ id, ...query }, []);
      } catch (err) {
        this.waiting.delete(id);
        this.armIdle();
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  private ensureWorker(): SessionFileWorker {
    if (this.worker) return this.worker;
    const worker = this.spawn();
    worker.unref?.();
    worker.on("message", (response) => this.onResponse(response));
    worker.on("error", (error) =>
      this.onDeath(worker, `the session file worker failed: ${error.message}`),
    );
    worker.on("exit", (code) =>
      this.onDeath(worker, `the session file worker exited (code ${code})`),
    );
    this.worker = worker;
    return worker;
  }

  private onResponse(response: SessionFileResponse): void {
    const waiter = this.waiting.get(response.id);
    if (!waiter) return;
    this.waiting.delete(response.id);
    if (response.ok) waiter.resolve(response);
    else waiter.reject(errorOfResponse(response));
    this.armIdle();
  }

  /** `worker` stopped by itself: what it held fails, and the next request starts a new one. */
  private onDeath(worker: SessionFileWorker, reason: string): void {
    if (this.worker !== worker) return;
    this.worker = undefined;
    clearTimeout(this.idleTimer);
    void worker.terminate().catch(() => undefined);
    this.failAll(new Error(reason));
  }

  private failAll(error: Error): void {
    const waiters = [...this.waiting.values()];
    this.waiting.clear();
    for (const waiter of waiters) waiter.reject(error);
  }

  private armIdle(): void {
    clearTimeout(this.idleTimer);
    if (!this.worker || this.waiting.size > 0) return;
    this.idleTimer = setTimeout(() => void this.endWorker(), this.idleMs);
    this.idleTimer.unref();
  }

  /** Detaches the worker first, so its exit event is not read as a death. */
  private endWorker(): Promise<unknown> {
    clearTimeout(this.idleTimer);
    const worker = this.worker;
    this.worker = undefined;
    return worker ? worker.terminate().catch(() => undefined) : Promise.resolve();
  }
}
