import {
  ForkError,
  type AgentForkMessage,
  type AgentTodoList,
  type ForkErrorCode,
} from "../../provider-contract.js";
import type { TimelineRow } from "../../timeline-store.js";
import { forkMessagesFromSessionFile, forkSessionFile, type ForkedFile } from "./session-fork.js";
import { hydrateTimelineFromSessionFile, readTodosFromSessionFile } from "./session-hydration.js";

/**
 * The messages between the daemon's `SessionFileReader` and the worker thread that parses Pi's
 * session files (features/daemon-performance.md § C1). One request, one response, matched by `id`.
 */

/** What the worker is asked to do with one session file. */
export type SessionFileQuery =
  | { kind: "rows" | "todos" | "fork_messages"; file: string }
  | { kind: "fork"; file: string; entryId: string; cwd: string; title: string };

export type SessionFileKind = SessionFileQuery["kind"];

export type SessionFileRequest = SessionFileQuery & { id: number };

/**
 * `rows` for a `"rows"` request, `todos` for a `"todos"` one, `messages` for `"fork_messages"`,
 * `forked` for `"fork"`; `error` when the work threw (`code` when it was a refused fork).
 */
export type SessionFileResponse =
  | { id: number; ok: true; kind: "rows"; rows: TimelineRow[] }
  | { id: number; ok: true; kind: "todos"; todos: AgentTodoList }
  | { id: number; ok: true; kind: "fork_messages"; messages: AgentForkMessage[] }
  | { id: number; ok: true; kind: "fork"; forked: ForkedFile }
  | { id: number; ok: false; error: string; code?: ForkErrorCode };

/** The error a failed response stands for: a `ForkError` again when the worker refused a fork. */
export function errorOfResponse(response: { error: string; code?: ForkErrorCode }): Error {
  return response.code ? new ForkError(response.code, response.error) : new Error(response.error);
}

/**
 * Answer one request with the functions that parse Pi's file (`session-hydration.ts`,
 * `session-fork.ts`): `hydrateTimelineFromSessionFile` never throws (a missing or damaged file is
 * `[]`); the others throw for an unreadable file, which becomes an `ok: false` answer. Shared by
 * the worker thread and the in-thread worker the tests use.
 */
export function answerSessionFileRequest(request: SessionFileRequest): SessionFileResponse {
  const { id } = request;
  try {
    switch (request.kind) {
      case "rows":
        return { id, ok: true, kind: "rows", rows: hydrateTimelineFromSessionFile(request.file) };
      case "todos":
        return { id, ok: true, kind: "todos", todos: readTodosFromSessionFile(request.file) };
      case "fork_messages":
        return {
          id,
          ok: true,
          kind: "fork_messages",
          messages: forkMessagesFromSessionFile(request.file),
        };
      case "fork":
        return {
          id,
          ok: true,
          kind: "fork",
          forked: forkSessionFile(request.file, request.entryId, {
            cwd: request.cwd,
            title: request.title,
          }),
        };
    }
  } catch (err) {
    return {
      id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      ...(err instanceof ForkError ? { code: err.code } : {}),
    };
  }
}
