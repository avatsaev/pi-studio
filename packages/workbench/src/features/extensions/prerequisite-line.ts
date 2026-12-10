/**
 * The "Python for plots" line under a pack's packages (`swe/features/managed-python.md` § Workbench):
 * what a pack prerequisite's state reads as. Pure; shared by Settings → Extensions and the onboarding
 * summary. A state a newer daemon adds passes through as `<title>: <state>`.
 */

import type { PrerequisiteState } from "@av-pi-studio/protocol";
import type { StatusTone } from "./extensions-presentation.js";

export interface PrerequisiteLine {
  /** "Python for plots". */
  label: string;
  /** What follows the label: "ready (Python 3.12.4)". */
  status: string;
  /** `label: status`. */
  text: string;
  tone: StatusTone;
  /** The state is `installing`: the row shows its spinner. */
  busy: boolean;
  /** `failed` only: what to run by hand. */
  command: string | undefined;
  /** `failed` only: "Next automatic try: 14:05" when the daemon will try again by itself. */
  next: string | undefined;
  /** `failed` only: Try again applies. */
  retry: boolean;
}

const MAX_MESSAGE_LENGTH = 160;

/** The step names in install order; the position is the "step N of 3". */
const STEPS: readonly string[] = ["tool", "python", "packages"];

/** The user-facing name of a known prerequisite; any other shows the daemon's title. */
function prerequisiteLabel(p: PrerequisiteState): string {
  return p.id === "python" ? "Python for plots" : p.title;
}

/** The last non-empty line of a message (a tool's output ends with the reason), capped. */
function lastLine(message: string): string {
  const line = message.trim().split("\n").at(-1)?.trim() ?? "";
  return line.length > MAX_MESSAGE_LENGTH ? `${line.slice(0, MAX_MESSAGE_LENGTH - 1)}…` : line;
}

/** The time of the next automatic try; an unparsable one shows as sent. */
function nextTryText(retryAt: string): string {
  const at = new Date(retryAt);
  if (Number.isNaN(at.getTime())) return `Next automatic try: ${retryAt}`;
  const time = at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return `Next automatic try: ${time}`;
}

export function prerequisiteLine(p: PrerequisiteState): PrerequisiteLine {
  const label = prerequisiteLabel(p);
  const line = (status: string, rest: Partial<PrerequisiteLine>): PrerequisiteLine => ({
    label,
    status,
    text: `${label}: ${status}`,
    tone: "neutral",
    busy: false,
    command: undefined,
    next: undefined,
    retry: false,
    ...rest,
  });
  switch (p.state) {
    case "host":
      return line(`using ${p.path ?? "the host's Python"}`, { tone: "muted" });
    case "installing": {
      const index = STEPS.indexOf(p.step ?? "");
      const step = index < 0 ? "" : ` (step ${index + 1} of ${STEPS.length})`;
      return line(`installing${step}`, { tone: "warning", busy: true });
    }
    case "ready": {
      const version = p.pythonVersion === undefined ? "" : ` (Python ${p.pythonVersion})`;
      return line(`ready${version}`, { tone: "success" });
    }
    case "failed": {
      const message = lastLine(p.message ?? "");
      return line(`not set up.${message === "" ? "" : ` ${message}`}`, {
        tone: "danger",
        command: p.command === undefined || p.command === "" ? undefined : p.command,
        next: p.retryAt === undefined ? undefined : nextTryText(p.retryAt),
        retry: true,
      });
    }
    case "off":
      return line("turned off on this daemon", { tone: "muted" });
    default:
      return line(p.state, {});
  }
}

/** A change that only moved a prerequisite: the Pi package list is unchanged by it (L2). */
export function refetchesPiPackages(reason: string): boolean {
  return reason !== "prerequisite";
}
