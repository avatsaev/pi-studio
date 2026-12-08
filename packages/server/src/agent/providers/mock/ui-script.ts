/**
 * Scripted UI-dialog trigger for the mock provider (sprint-068/task-001). Lets a browser-connected
 * client raise every `agent_ui_*` dialog state by typing a `#ui ...` prompt, so the extension-UI
 * dialog rendering shipped in this sprint can be visually signed off against a running dev daemon
 * with no real `pi` process and no real interactive extension.
 *
 * `parseUiScript` is a **pure** parser with a cheap prefix check: it returns `null` for the
 * overwhelmingly common case (an ordinary prompt, including one that merely mentions `#ui` later in
 * the text), and a list of `UiScriptStep`s to raise for a recognised `#ui ...` prompt. Wiring the
 * result into a turn — raising the dialogs, waiting for answers, echoing them as assistant text — is
 * `MockAgentSession`'s job, not this module's; this module only decides *what* to raise.
 *
 * Grammar (also echoed verbatim by `#ui help`):
 *
 *   #ui select                one dialog, two short options (Allow / Block)
 *   #ui confirm                title + message
 *   #ui input                  single-line field with a placeholder
 *   #ui editor                 multi-line field, prefilled
 *   #ui unknown                a method Pi has never defined, still answerable (Cancel only)
 *   #ui select:9               nine options — past the § 12 stacking+scroll threshold
 *   #ui select:empty           an empty `options` array
 *   #ui select:long            self-numbered options, captured verbatim from a live run
 *   #ui input:multiline        a title with a hard line break and a bracketed extension prefix
 *   #ui notify                 a transient info-level `notify` — no dialog, no answer, no echo
 *   #ui notify:warning         a transient warning-level `notify`
 *   #ui notify:error           a transient error-level `notify`
 *   #ui set_editor_text        a transient `set_editor_text` — replaces the composer draft
 *   #ui status [text]          a retained status chip (default text "Build passing"); the text is the rest of the prompt
 *   #ui status:clear           removes that status
 *   #ui widget                 a retained widget above the editor, 3 lines
 *   #ui widget:below           a retained widget below the editor, 3 lines
 *   #ui widget:long            the above-editor widget again, 40 lines
 *   #ui widget:clear           removes both widgets
 *   #ui notify:long            a transient info-level `notify` with a 20-line report
 *   #ui <method> timeout=<s>   adds a deadline in seconds (rejected for `editor` — see Notes)
 *
 * Notes: `editor` has no `timeout` field on Pi's real wire (the visual spec's § 00 wire table lists
 * one in error — sprint-068/task-009 files the correction), so `#ui editor timeout=5` is rejected
 * (parses to `null`, falling through to an ordinary echoed turn) rather than emit a field Pi could
 * never actually send.
 */

/** One dialog to raise. `payload` field names match the visual spec's § 00 wire table exactly. */
export interface UiScriptStep {
  method: string;
  payload: Record<string, unknown>;
  expectsResponse: boolean;
  timeoutMs?: number;
  /** True: this dialog is raised and its answer is awaited before the turn can complete — the
   *  normal, single-dialog case. False: raised without individually waiting — used only by
   *  `#ui multi`, where every step is raised up front and the turn waits on all of them together.
   *  Unrelated to `expectsResponse: false` (a transient like `notify`) — those never produce an
   *  answer to await regardless of this field; see `mock-provider.ts`'s `raiseScriptedDialog`. */
  await: boolean;
  /** A retained surface's key (`status:<key>`, `widget:<key>`): the request replaces that surface. */
  surfaceKey?: string;
  /** With `surfaceKey`: the surface is removed (Pi clears a status or widget by omitting its text or lines). */
  removed?: boolean;
}

const SELECT_ALLOW_BLOCK: Record<string, unknown> = {
  title: "Allow this extension to modify /etc/hosts?",
  options: ["Allow", "Block"],
};

const CONFIRM_CLEAR_SESSION: Record<string, unknown> = {
  title: "Clear session?",
  message: "All messages will be lost. The transcript can't be recovered afterwards.",
};

const INPUT_RELEASE_TAG: Record<string, unknown> = {
  title: "Enter a release tag",
  placeholder: "v2.4.1",
};

const EDITOR_COMMIT_MESSAGE: Record<string, unknown> = {
  title: "Edit commit message before pushing",
  prefill:
    "fix: retry dns lookups with backoff\n\nAdds exponential backoff to the connectivity\ncheck skill after repeated timeouts.",
};

// Verbatim from the visual spec § 05 (unrecognised-method card) — a method Pi has never defined.
const UNKNOWN_METHOD_PAYLOAD: Record<string, unknown> = {
  title: "Select a window",
  min: 0,
  max: 240,
};

// Verbatim from § 12 "NINE OPTIONS · SCROLLS AT SIX".
const SELECT_NINE_OPTIONS: Record<string, unknown> = {
  title: "Pick a target",
  options: [
    "staging-eu",
    "staging-us",
    "prod-eu",
    "prod-us",
    "prod-apac",
    "canary-1",
    "canary-2",
    "local",
    "dry-run",
  ],
};

const SELECT_EMPTY_OPTIONS: Record<string, unknown> = {
  title: "Pick a window",
  options: [] as string[],
};

// Verbatim from § 03 "SELECT · STACKED, THE COMMON CASE" — a live capture: the extension numbered
// its own options and prefixed its own title. Never rewritten (§ 03/§ 12).
const SELECT_LONG_LABELS: Record<string, unknown> = {
  title: "[Color] Which color do you pick?",
  options: ["1. Red — Pick the color red.", "2. Blue — Pick the color blue.", "3. Type something."],
};

// Verbatim from § 03 "INPUT · HARD BREAK, BRACKETED PREFIX" — also a live capture.
const INPUT_MULTILINE: Record<string, unknown> = {
  title: "[Color] Which color do you pick?\n\nType your answer:",
};

// § 00's wire table: `notify`'s `message` is required, `level` optional (absent ⇒ the client
// normalizes to "info" — `agent-ui-state.ts`'s `buildTransientEffects`). These three exercise all
// three levels § 11 treats distinctly.
const NOTIFY_INFO: Record<string, unknown> = {
  message: "Sync complete.",
};
const NOTIFY_WARNING: Record<string, unknown> = {
  message: "Rate limit approaching — 80% of quota used.",
  level: "warning",
};
const NOTIFY_ERROR: Record<string, unknown> = {
  message: "Failed to reach the remote index.",
  level: "error",
};

// § 00's wire table: `set_editor_text` carries only `text` — captured verbatim from § 11's own
// mock ("REPLACEMENT LANDED").
const SET_EDITOR_TEXT: Record<string, unknown> = {
  text: "retry the dns lookups with a 2s backoff",
};

// Retained surfaces. Field names are Pi's (`rpc.md` § Extension UI Protocol): a status is
// `statusKey` + `statusText`, a widget `widgetKey` + `widgetLines` + `widgetPlacement`; a clear
// sends the key alone.
const STATUS_KEY = "mock";
const STATUS_DEFAULT_TEXT = "Build passing";
const WIDGET_KEY = "mock-widget";
const WIDGET_BELOW_KEY = "mock-widget-below";

/** `count` numbered lines for a widget or a report, each under `label`. */
function numberedLines(label: string, count: number): string[] {
  return Array.from({ length: count }, (_, i) => `${label} ${i + 1}`);
}

const NOTIFY_LONG: Record<string, unknown> = {
  message: ["Sync report", ...numberedLines("  file synced:", 19)].join("\n"),
};

const HELP_TEXT = `#ui script recipes:
  #ui select                one dialog, two short options (Allow / Block)
  #ui confirm                title + message
  #ui input                  single-line field with a placeholder
  #ui editor                 multi-line field, prefilled
  #ui unknown                a method Pi has never defined, still answerable (Cancel only)
  #ui select:9               nine options — past the stacking+scroll threshold
  #ui select:empty           an empty options array
  #ui select:long            self-numbered options, captured verbatim from a live run
  #ui input:multiline        a title with a hard break and a bracketed extension prefix
  #ui notify                 a transient info-level notify — no dialog, no answer, no echo
  #ui notify:warning         a transient warning-level notify
  #ui notify:error           a transient error-level notify
  #ui set_editor_text        a transient set_editor_text — replaces the composer draft
  #ui status [text]          a retained status chip (default "Build passing")
  #ui status:clear           removes that status
  #ui widget                 a retained widget above the editor, 3 lines
  #ui widget:below           a retained widget below the editor, 3 lines
  #ui widget:long            the above-editor widget again, 40 lines
  #ui widget:clear           removes both widgets
  #ui notify:long            a transient info-level notify with a 20-line report
  #ui <method> timeout=<s>   adds a deadline in seconds (rejected for editor)
  #ui multi <n>              raises n dialogs at once, none awaited individually
  #ui help                   this list`;

export function getUiScriptHelpText(): string {
  return HELP_TEXT;
}

function buildStep(
  method: string,
  payload: Record<string, unknown>,
  timeoutMs: number | undefined,
): UiScriptStep {
  return {
    method,
    payload,
    expectsResponse: true,
    ...(timeoutMs !== undefined ? { timeoutMs } : {}),
    await: true,
  };
}

/** Like `buildStep`, but for a fire-and-forget transient (`notify`) — `expectsResponse: false`,
 *  no `timeoutMs` (transients have no deadline field on the real wire). */
function buildTransientStep(method: string, payload: Record<string, unknown>): UiScriptStep {
  return { method, payload, expectsResponse: false, await: true };
}

/** A retained-surface step (`setStatus`, `setWidget`): fire-and-forget, keyed by `surfaceKey`; `removed` clears it. */
function buildSurfaceStep(
  method: "setStatus" | "setWidget",
  surfaceKey: string,
  payload: Record<string, unknown>,
  removed = false,
): UiScriptStep {
  return {
    method,
    payload,
    expectsResponse: false,
    await: true,
    surfaceKey,
    ...(removed ? { removed: true } : {}),
  };
}

function widgetStep(
  key: string,
  placement: "aboveEditor" | "belowEditor",
  lines: string[],
): UiScriptStep {
  return buildSurfaceStep("setWidget", `widget:${key}`, {
    widgetKey: key,
    widgetLines: lines,
    widgetPlacement: placement,
  });
}

/** Parses a `#ui ...` prompt into the dialog(s) it describes. Returns `null` when `prompt` is not a
 *  recognised script — the overwhelmingly common case, kept a cheap prefix check. */
export function parseUiScript(prompt: string): UiScriptStep[] | null {
  const trimmed = prompt.trim();
  if (!/^#ui(\s|$)/i.test(trimmed)) return null;

  const rest = trimmed.slice(3).trim();
  if (rest === "") return null;
  if (rest === "help") return [];

  const multiMatch = /^multi\s+(\d+)$/.exec(rest);
  if (multiMatch) {
    const n = Number(multiMatch[1]);
    if (!Number.isInteger(n) || n < 1) return null;
    return Array.from({ length: n }, (_, i) => ({
      method: "select",
      payload: { title: `Question ${i + 1} of ${n}`, options: ["Allow", "Block"] },
      expectsResponse: true,
      await: false,
    }));
  }

  // A status text is free text: the rest of the prompt, not a recipe's flags.
  const statusMatch = /^status(:clear)?(?:\s+([\s\S]+))?$/.exec(rest);
  if (statusMatch) {
    const [, clear, text] = statusMatch;
    if (clear) {
      if (text !== undefined) return null;
      return [
        buildSurfaceStep("setStatus", `status:${STATUS_KEY}`, { statusKey: STATUS_KEY }, true),
      ];
    }
    return [
      buildSurfaceStep("setStatus", `status:${STATUS_KEY}`, {
        statusKey: STATUS_KEY,
        statusText: text ?? STATUS_DEFAULT_TEXT,
      }),
    ];
  }

  const tokens = rest.split(/\s+/);
  const recipe = tokens[0]!;
  const extraTokens = tokens.slice(1);
  if (extraTokens.some((t) => !/^timeout=\d+$/.test(t))) return null;
  const timeoutToken = extraTokens[0];
  const timeoutMs = timeoutToken ? Number(timeoutToken.slice("timeout=".length)) * 1000 : undefined;

  const [method, variant] = recipe.split(":");

  switch (method) {
    case "unknown":
      if (variant !== undefined || timeoutMs !== undefined) return null;
      return [buildStep("pickRange", UNKNOWN_METHOD_PAYLOAD, undefined)];

    case "editor":
      // Pi's editor has no `timeout` field on the real wire — reject rather than fabricate one.
      if (variant !== undefined || timeoutMs !== undefined) return null;
      return [buildStep("editor", EDITOR_COMMIT_MESSAGE, undefined)];

    case "select": {
      let payload = SELECT_ALLOW_BLOCK;
      if (variant === "9") payload = SELECT_NINE_OPTIONS;
      else if (variant === "empty") payload = SELECT_EMPTY_OPTIONS;
      else if (variant === "long") payload = SELECT_LONG_LABELS;
      else if (variant !== undefined) return null;
      return [buildStep("select", payload, timeoutMs)];
    }

    case "confirm":
      if (variant !== undefined) return null;
      return [buildStep("confirm", CONFIRM_CLEAR_SESSION, timeoutMs)];

    case "input": {
      let payload = INPUT_RELEASE_TAG;
      if (variant === "multiline") payload = INPUT_MULTILINE;
      else if (variant !== undefined) return null;
      return [buildStep("input", payload, timeoutMs)];
    }

    case "notify": {
      if (timeoutMs !== undefined) return null; // transients have no deadline field on the wire
      let payload = NOTIFY_INFO;
      if (variant === "warning") payload = NOTIFY_WARNING;
      else if (variant === "error") payload = NOTIFY_ERROR;
      else if (variant === "long") payload = NOTIFY_LONG;
      else if (variant !== undefined) return null;
      return [buildTransientStep("notify", payload)];
    }

    case "widget": {
      if (timeoutMs !== undefined) return null;
      switch (variant) {
        case undefined:
          return [widgetStep(WIDGET_KEY, "aboveEditor", numberedLines("widget line", 3))];
        case "below":
          return [widgetStep(WIDGET_BELOW_KEY, "belowEditor", numberedLines("widget line", 3))];
        case "long":
          return [widgetStep(WIDGET_KEY, "aboveEditor", numberedLines("widget line", 40))];
        case "clear":
          return [WIDGET_KEY, WIDGET_BELOW_KEY].map((key) =>
            buildSurfaceStep("setWidget", `widget:${key}`, { widgetKey: key }, true),
          );
        default:
          return null;
      }
    }

    case "set_editor_text":
      if (variant !== undefined || timeoutMs !== undefined) return null;
      return [buildTransientStep("set_editor_text", SET_EDITOR_TEXT)];

    default:
      return null;
  }
}
