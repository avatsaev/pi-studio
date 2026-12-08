/**
 * Test fixtures of the questionnaire tests: the tool call, and the dialogs, of the owner's three
 * questions (`Multi 4 opts`, `Preview code`, `Custom text`) as rpiv-ask-user-question 2.16.0's
 * `rpc-fallback.ts` raises them. The dialog titles and option lines are literal copies of what that
 * source builds for these arguments, not derived with the mirror's own helpers, so a mirror bug
 * cannot hide behind itself. Only tests import this.
 */

import type { AgentUiPendingEntry, AgentUiResolvedEntry } from "@av-pi-studio/client";
import type { ToolCallDetail } from "@av-pi-studio/protocol";
import type { ToolRow } from "../../timeline/row-model.js";

export const OWNER_ARGUMENTS = {
  questions: [
    {
      question: "Which of these tools should we test next?",
      header: "Multi 4 opts",
      multiSelect: true,
      options: [
        { label: "bash", description: "Run shell commands" },
        { label: "grep", description: "Search file contents" },
        { label: "read", description: "Read files" },
        { label: "edit", description: "Edit files" },
      ],
    },
    {
      question: "Which code style do you prefer?",
      header: "Preview code",
      options: [
        {
          label: "Rust",
          description: "Rust snippet",
          preview: 'fn main() {\n    println!("hello");\n}',
        },
        {
          label: "Go",
          description: "Go snippet",
          preview: 'func main() {\n    fmt.Println("hello")\n}',
        },
        { label: "Python", description: "Python snippet", preview: 'print("hello")' },
        { label: "TypeScript", description: "TS snippet", preview: 'console.log("hello");' },
      ],
    },
    {
      question: "Which of these is closest to your mood?",
      header: "Custom text",
      options: [
        { label: "Happy", description: "Feeling good" },
        { label: "Calm", description: "Taking it easy" },
        { label: "Tired", description: "Need rest" },
        { label: "Curious", description: "Want to explore" },
      ],
    },
  ],
};

/** One single-select question without a header. */
export const HEADERLESS_ARGUMENTS = {
  questions: [
    {
      question: "Pick a color?",
      header: "",
      options: [
        { label: "Red", description: "Warm" },
        { label: "Blue", description: "Cool" },
      ],
    },
  ],
};

export interface DialogFixture {
  method: "select" | "input";
  payload: Record<string, unknown>;
}

/** Question 1 (multi-select): one input. */
export const MULTI_DIALOG: DialogFixture = {
  method: "input",
  payload: {
    title:
      '[Multi 4 opts] Which of these tools should we test next?\n\n1. bash — Run shell commands\n2. grep — Search file contents\n3. read — Read files\n4. edit — Edit files\n\nEnter the numbers of all that apply, comma-separated (e.g. "1,3"). Add "; custom answer" to include your own text, or type only custom text.',
    placeholder: "1,3; custom answer",
  },
};

/** Question 2 (single-select with previews folded into the title): one select. */
export const PREVIEW_DIALOG: DialogFixture = {
  method: "select",
  payload: {
    title:
      '[Preview code] Which code style do you prefer?\n\n--- 1. Rust preview ---\nfn main() {\n    println!("hello");\n}\n\n--- 2. Go preview ---\nfunc main() {\n    fmt.Println("hello")\n}\n\n--- 3. Python preview ---\nprint("hello")\n\n--- 4. TypeScript preview ---\nconsole.log("hello");',
    options: [
      "1. Rust — Rust snippet",
      "2. Go — Go snippet",
      "3. Python — Python snippet",
      "4. TypeScript — TS snippet",
      "5. Type something.",
    ],
  },
};

/** Question 3 (single-select, no previews): the select. */
export const MOOD_DIALOG: DialogFixture = {
  method: "select",
  payload: {
    title: "[Custom text] Which of these is closest to your mood?",
    options: [
      "1. Happy — Feeling good",
      "2. Calm — Taking it easy",
      "3. Tired — Need rest",
      "4. Curious — Want to explore",
      "5. Type something.",
    ],
  },
};

/** Question 3's follow-up input after "Type something.". */
export const MOOD_OWN_DIALOG: DialogFixture = {
  method: "input",
  payload: {
    title:
      "[Custom text] Which of these is closest to your mood?\n\n1. Happy — Feeling good\n2. Calm — Taking it easy\n3. Tired — Need rest\n4. Curious — Want to explore\n\nType your answer:",
    placeholder: "",
  },
};

/** The header-less question's select. */
export const HEADERLESS_DIALOG: DialogFixture = {
  method: "select",
  payload: {
    title: "Pick a color?",
    options: ["1. Red — Warm", "2. Blue — Cool", "3. Type something."],
  },
};

const BASE_TIME = Date.UTC(2026, 11, 8, 17, 0, 0);

/** Epoch ms `offset` ms after the fixtures' start. */
export function at(offset: number): number {
  return BASE_TIME + offset;
}

export function toolRow(
  callId: string,
  tool: Partial<Extract<ToolCallDetail, { kind: "tool" }>> = {},
  overrides: Partial<ToolRow> = {},
): ToolRow {
  return {
    kind: "tool",
    id: `row-${callId}`,
    callId,
    tool: { kind: "tool", name: "ask_user_question", arguments: OWNER_ARGUMENTS, ...tool },
    status: "running",
    timestamp: new Date(at(0)).toISOString(),
    ...overrides,
  };
}

export function pendingDialog(
  requestId: string,
  dialog: DialogFixture,
  createdAt: number,
  overrides: Partial<AgentUiPendingEntry> = {},
): AgentUiPendingEntry {
  return {
    requestId,
    agentId: "agent-1",
    method: dialog.method,
    payload: dialog.payload,
    createdAt,
    receivedAt: createdAt,
    answerable: true,
    ...overrides,
  };
}

export function resolvedDialog(
  requestId: string,
  dialog: DialogFixture,
  createdAt: number,
  overrides: Partial<AgentUiResolvedEntry> = {},
): AgentUiResolvedEntry {
  return {
    requestId,
    agentId: "agent-1",
    method: dialog.method,
    payload: dialog.payload,
    createdAt,
    reason: "answered",
    ...overrides,
  };
}
