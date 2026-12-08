/**
 * Agent status line — one pure decision of what the line above the composer shows
 * (swe/features/agent-status-line.md). Rendering and Esc wiring live elsewhere.
 */

import type { AgentStatus } from "@av-pi-studio/protocol";

import type { TimelineRow } from "../../timeline/row-model";

export type StatusLine =
  | { kind: "hidden" }
  | {
      kind: "working";
      phrase: string;
      detail?: string;
      startedAt: number;
      stopArmed: boolean;
    }
  | { kind: "compacting"; startedAt: number; stopArmed: boolean }
  | { kind: "waiting"; dialogCount: number };

export interface StatusLineInput {
  status: AgentStatus;
  compacting: boolean;
  pendingDialogs: number;
  /** Loaded timeline, newest last. */
  rows: TimelineRow[];
  turnStartedAt?: number;
  stopArmedUntil?: number;
  now: number;
}

/** How long the first Esc keeps the line armed for the confirming second Esc. */
export const ESC_ARM_MS = 3000;

const SEARCH_TOOL_NAMES: Record<string, true> = { grep: true, find: true, glob: true, ls: true };

interface Phrase {
  phrase: string;
  detail?: string;
}

const THINKING: Phrase = { phrase: "Thinking" };

function basename(path: string | undefined): string | undefined {
  if (!path) return undefined;
  const trimmed = path.replace(/[\\/]+$/, "");
  const name = trimmed.slice(Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\")) + 1);
  return name || undefined;
}

function firstLine(text: string | undefined): string | undefined {
  const line = text
    ?.split(/\r?\n/)
    .find((l) => l.trim() !== "")
    ?.trim();
  return line || undefined;
}

function withDetail(verb: string, detail: string | undefined): Phrase {
  return detail ? { phrase: `${verb} ${detail}`, detail } : { phrase: verb };
}

function phraseOf(row: TimelineRow): Phrase | null {
  switch (row.kind) {
    case "reasoning":
      return row.streaming ? THINKING : null;
    case "assistant":
      return row.streaming ? { phrase: "Writing" } : null;
    case "tool": {
      if (row.status !== "running") return null;
      const tool = row.tool;
      switch (tool.kind) {
        case "shell":
          return withDetail("Running", firstLine(tool.command));
        case "edit":
          return withDetail("Editing", basename(tool.path));
        case "write":
          return withDetail("Writing", basename(tool.path));
        case "read":
          return withDetail("Reading", basename(tool.path));
        case "search":
          return { phrase: "Searching" };
        case "tool":
          return Object.hasOwn(SEARCH_TOOL_NAMES, tool.name.toLowerCase())
            ? { phrase: "Searching" }
            : { phrase: `Using ${tool.name}`, detail: tool.name };
        default:
          return null;
      }
    }
    default:
      return null;
  }
}

/** Newest running row of the current turn (after the last user row), else `Thinking`. */
function currentPhrase(rows: TimelineRow[]): Phrase {
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i];
    if (!row) continue;
    if (row.kind === "user") break;
    const p = phraseOf(row);
    if (p) return p;
  }
  return THINKING;
}

export function deriveStatusLine(input: StatusLineInput): StatusLine {
  const { status, compacting, pendingDialogs, rows, turnStartedAt, stopArmedUntil, now } = input;
  if (pendingDialogs > 0) return { kind: "waiting", dialogCount: pendingDialogs };
  const running = status === "running";
  if (!running && !compacting) return { kind: "hidden" };
  const startedAt = turnStartedAt ?? now;
  const stopArmed = stopArmedUntil !== undefined && now < stopArmedUntil;
  if (compacting) return { kind: "compacting", startedAt, stopArmed };
  const p = currentPhrase(rows);
  return {
    kind: "working",
    phrase: p.phrase,
    ...(p.detail !== undefined ? { detail: p.detail } : {}),
    startedAt,
    stopArmed,
  };
}

/** `m:ss` (minutes unbounded); negative input clamps to `0:00`. */
export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s < 10 ? "0" : ""}${s}`;
}

export interface EscStopResult {
  action: "arm" | "stop" | "none";
  armedUntil?: number;
}

/**
 * One step of the double-Esc rule. `armedUntil` is the current arm deadline (if any).
 * Not stoppable → `none`; armed and unexpired → `stop` (disarmed); else `arm` for 3 s.
 */
export function escStop(
  state: { armedUntil?: number; stoppable?: boolean },
  now: number,
): EscStopResult {
  if (state.stoppable === false) return { action: "none" };
  if (state.armedUntil !== undefined && now < state.armedUntil) return { action: "stop" };
  return { action: "arm", armedUntil: now + ESC_ARM_MS };
}
