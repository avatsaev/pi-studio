import type { AgentTodoList } from "../../provider-contract.js";
import type { TimelineRow } from "../../timeline-store.js";
import { hydrateTimelineFromSessionFile, readTodosFromSessionFile } from "./session-hydration.js";

/**
 * The messages between the daemon's `SessionFileReader` and the worker thread that parses Pi's
 * session files (features/daemon-performance.md § C1). One request, one response, matched by `id`.
 */

/** What the worker is asked to derive from one session file. */
export type SessionFileKind = "rows" | "todos";

export interface SessionFileRequest {
  id: number;
  kind: SessionFileKind;
  file: string;
}

/** `rows` for a `"rows"` request, `todos` for a `"todos"` one, `error` when the read threw. */
export type SessionFileResponse =
  | { id: number; ok: true; kind: "rows"; rows: TimelineRow[] }
  | { id: number; ok: true; kind: "todos"; todos: AgentTodoList }
  | { id: number; ok: false; error: string };

/**
 * Answer one request with the two functions that parse Pi's file (`session-hydration.ts`):
 * `hydrateTimelineFromSessionFile` never throws (a missing or damaged file is `[]`);
 * `readTodosFromSessionFile` throws for an unreadable file, which becomes an `ok: false` answer.
 * Shared by the worker thread and the in-thread worker the tests use.
 */
export function answerSessionFileRequest(request: SessionFileRequest): SessionFileResponse {
  try {
    if (request.kind === "rows") {
      return {
        id: request.id,
        ok: true,
        kind: "rows",
        rows: hydrateTimelineFromSessionFile(request.file),
      };
    }
    return {
      id: request.id,
      ok: true,
      kind: "todos",
      todos: readTodosFromSessionFile(request.file),
    };
  } catch (err) {
    return { id: request.id, ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
