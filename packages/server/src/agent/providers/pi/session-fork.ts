import { rmSync } from "node:fs";
import { dirname } from "node:path";

import {
  SessionManager,
  type SessionEntry,
  type SessionMessageEntry,
} from "@earendil-works/pi-coding-agent";

import { expandHome } from "../../../files/resolve-path.js";
import {
  invalidForkEntry,
  type AgentForkMessage,
  type ForkSessionOptions,
  type ForkSessionResult,
} from "../../provider-contract.js";
import { imagesOf, textOf } from "./message-content.js";

/**
 * Forking a stored Pi session without a Pi process (features/conversation-fork.md § Pi provider).
 * Mirrors what Pi's own `fork()` does to the session file (`agent-session-runtime.js`), minus the
 * runtime teardown and rebuild: the SDK's `SessionManager.open(...).createBranchedSession(leaf)`
 * writes a new JSONL holding the root-to-leaf path and its labels, with `parentSession` pointing at
 * the source. Both functions are synchronous file work: the daemon runs them in the session file
 * worker thread (`session-file-protocol.ts`).
 *
 * Opening a session file migrates and rewrites it when it was written by an older Pi (version
 * header below `CURRENT_SESSION_VERSION`); a file the running Pi wrote is read-only here. The
 * daemon's other process-less reads (`session-hydration.ts`) open files the same way.
 */

/** What forking one message produced: the new session file (`null` for none) and the message. */
export interface ForkedFile {
  file: string | null;
  text: string;
  images: ForkSessionResult["images"];
}

type UserMessageEntry = SessionMessageEntry & { message: { role: "user" } };

function isUserMessage(entry: SessionEntry): entry is UserMessageEntry {
  return entry.type === "message" && entry.message.role === "user";
}

/**
 * The user messages of the file's active branch, oldest first: one per message, an image-only one
 * with `text: ""`, so a message's position here is its position among the timeline's user rows.
 * A missing file is an empty session; a file that is not a Pi session throws.
 */
export function forkMessagesFromSessionFile(sessionFile: string): AgentForkMessage[] {
  const messages: AgentForkMessage[] = [];
  for (const entry of SessionManager.open(sessionFile).getBranch()) {
    if (isUserMessage(entry)) {
      messages.push({ entryId: entry.id, text: textOf(entry.message.content) });
    }
  }
  return messages;
}

/**
 * Branch `sessionFile` up to, and excluding, the user message `entryId`, next to the source file
 * (whatever session directory `PI_STUDIO_PI_HOME` or the provider's env chose), and name the new
 * session `opts.title`. `file` is `null` when nothing precedes the message (it is the first one, or
 * only setup entries come before it): Pi writes no file for a session without a conversation, and
 * the new agent starts empty. The source file is never written (see the note above on old files).
 * Throws a `ForkError` (`invalid_entry`) for an id that is not a user message of the active branch.
 */
export function forkSessionFile(
  sessionFile: string,
  entryId: string,
  opts: ForkSessionOptions,
): ForkedFile {
  const manager = SessionManager.open(sessionFile, dirname(sessionFile), expandHome(opts.cwd));
  const branch = manager.getBranch();
  const entry = branch.find((candidate) => candidate.id === entryId);
  if (!entry || !isUserMessage(entry)) throw invalidForkEntry(entryId);

  const { content } = entry.message;
  const text = textOf(content);
  const images = (imagesOf(content) ?? []).filter(
    (image): image is { mimeType: string; data: string } =>
      typeof image.mimeType === "string" && typeof image.data === "string",
  );

  // Pi writes a session file only once it holds a user or assistant message
  // (`SessionManager._hasConversation`); an earlier branch of setup entries alone is no session.
  let hasConversation = false;
  for (const before of branch) {
    if (before === entry) break;
    if (
      before.type === "message" &&
      (before.message.role === "user" || before.message.role === "assistant")
    ) {
      hasConversation = true;
      break;
    }
  }
  if (entry.parentId === null || !hasConversation) return { file: null, text, images };

  // Repoints `manager` at the new file, which is already written because the branch has a
  // conversation; the session name is then appended to that file, never to the source.
  const file = manager.createBranchedSession(entry.parentId);
  if (!file) throw new Error("Failed to create forked session");
  try {
    manager.appendSessionInfo(opts.title);
  } catch (err) {
    // A branch without its name would show in Pi's own session list under no title.
    rmSync(file, { force: true });
    throw err;
  }
  return { file, text, images };
}
