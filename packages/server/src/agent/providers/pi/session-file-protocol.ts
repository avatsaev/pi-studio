import {
  ForkError,
  ShakeError,
  type AgentForkMessage,
  type AgentTodoList,
  type ForkErrorCode,
  type ShakeErrorCode,
  type ShakeSessionResult,
} from "../../provider-contract.js";
import type { TimelineRow } from "../../timeline-store.js";
import { forkMessagesFromSessionFile, forkSessionFile, type ForkedFile } from "./session-fork.js";
import { hydrateTimelineFromSessionFile, readTodosFromSessionFile } from "./session-hydration.js";
import { shakeSessionFile } from "./session-shake.js";

/**
 * The messages between the daemon's `SessionFileReader` and the worker thread that parses Pi's
 * session files (features/daemon-performance.md § C1). One request, one response, matched by `id`.
 */

/** What the worker is asked to do with one session file. */
export type SessionFileQuery =
  | { kind: "rows" | "todos" | "fork_messages"; file: string }
  | { kind: "fork"; file: string; entryId: string; cwd: string; title: string }
  | { kind: "shake"; file: string; agentId: string; home: string };

export type SessionFileKind = SessionFileQuery["kind"];

export type SessionFileRequest = SessionFileQuery & { id: number };

/**
 * `rows` for a `"rows"` request, `todos` for a `"todos"` one, `messages` for `"fork_messages"`,
 * `forked` for `"fork"`, `shaken` for `"shake"`; `error` when the work threw (`code` when it was a
 * refused fork or shake).
 */
export type SessionFileResponse =
  | { id: number; ok: true; kind: "rows"; rows: TimelineRow[] }
  | { id: number; ok: true; kind: "todos"; todos: AgentTodoList }
  | { id: number; ok: true; kind: "fork_messages"; messages: AgentForkMessage[] }
  | { id: number; ok: true; kind: "fork"; forked: ForkedFile }
  | { id: number; ok: true; kind: "shake"; shaken: ShakeSessionResult }
  | { id: number; ok: false; error: string; code?: ForkErrorCode | ShakeErrorCode };

/** The error a failed response stands for: a `ForkError` or `ShakeError` again when the worker refused. */
export function errorOfResponse(response: {
  error: string;
  code?: ForkErrorCode | ShakeErrorCode;
}): Error {
  switch (response.code) {
    case undefined:
      return new Error(response.error);
    case "invalid_entry":
      return new ForkError(response.code, response.error);
    default:
      return new ShakeError(response.code, response.error);
  }
}

/**
 * Answer one request with the functions that parse Pi's file (`session-hydration.ts`,
 * `session-fork.ts`, `session-shake.ts`): `hydrateTimelineFromSessionFile` never throws (a missing or damaged file is
 * `[]`); the others throw for an unreadable file, which becomes an `ok: false` answer. Shared by
 * the worker thread and the in-thread worker the tests use.
 */
export async function answerSessionFileRequest(
  request: SessionFileRequest,
): Promise<SessionFileResponse> {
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
      case "shake":
        return {
          id,
          ok: true,
          kind: "shake",
          shaken: await shakeSessionFile(request.file, {
            agentId: request.agentId,
            home: request.home,
          }),
        };
    }
  } catch (err) {
    return {
      id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      ...(err instanceof ForkError || err instanceof ShakeError ? { code: err.code } : {}),
    };
  }
}
