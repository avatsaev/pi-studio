/**
 * What Settings → Context shows, as pure data (`swe/features/context-shake.md` § Settings): omp's
 * four Compaction controls — Auto-Compact, Compaction Method Order, Compaction Threshold,
 * Compaction Token Limit — their option lists, the line under each select, which controls are
 * disabled, and the sentence that says when compaction starts. The panel only draws it.
 *
 * The daemon owns the values (`-1` is "Default" for both numbers); this module never validates
 * them. A value the daemon holds that is not one of the offered choices (a hand-edited
 * `context-settings.json`) is still shown, as an extra option, so the select never lies.
 */

import type {
  ContextCompactionSettings,
  ContextCompactionSettingsPatch,
  ContextMethodOrder,
} from "@av-pi-studio/protocol";

/** The window the "compaction starts at" line is worked out for. */
export const REFERENCE_WINDOW_TOKENS = 200_000;

/** Pi's `compaction.reserveTokens` default: what "Default" leaves free below the window. */
export const DEFAULT_RESERVE_TOKENS = 16_384;

/** The "use the default" value of both numeric settings. */
export const DEFAULT_VALUE = -1;

export interface ContextOption {
  /** The select's value (a string: `-1`, `70`, `shake_then_summarize`). */
  value: string;
  label: string;
  /** The line shown under the select while this option is chosen. */
  description?: string;
}

export interface ContextSelectView {
  value: string;
  options: ContextOption[];
  /** The description of the chosen option, else the setting's own. */
  description: string;
}

export interface ContextSettingsView {
  /** Auto-Compact switch. */
  enabled: boolean;
  /** Method order, percent and token limit are disabled while Auto-Compact is off. */
  selectsDisabled: boolean;
  methodOrder: ContextSelectView;
  thresholdPercent: ContextSelectView;
  thresholdTokens: ContextSelectView;
  /** "On a 200K window, compaction starts at 140K tokens." */
  trigger: string;
}

export const ENABLED_DESCRIPTION = "Automatically compact context when it gets too large";

const METHOD_ORDER_DESCRIPTION = "How context is reduced when it gets too large";
const PERCENT_DESCRIPTION = "Percent threshold for context maintenance";
const TOKENS_DESCRIPTION = "Fixed token limit; overrides percentage if set";

const METHOD_ORDER_OPTIONS: { value: ContextMethodOrder; label: string; description: string }[] = [
  {
    value: "shake_then_summarize",
    label: "Shake, then summarize",
    description:
      "Remove old tool output first: instant, free, recoverable. Summarize with the model only if context stays above 80% of the threshold.",
  },
  {
    value: "summarize_only",
    label: "Summarize only",
    description: "Always summarize older history with the model.",
  },
];

const PERCENT_CHOICES = [10, 20, 30, 40, 50, 60, 70, 80, 90, 95] as const;

/** omp's wording for the points it describes; the others are left without a line. */
const PERCENT_NOTES: Record<number, string> = {
  50: "Halfway point",
  70: "Balanced",
  80: "Typical threshold",
  95: "Near context limit",
};

const TOKEN_CHOICES = [25_000, 50_000, 100_000, 150_000, 200_000, 300_000, 500_000] as const;

const PERCENT_DEFAULT: ContextOption = {
  value: String(DEFAULT_VALUE),
  label: "Default",
  description: "Window less its reserve",
};

const TOKENS_DEFAULT: ContextOption = {
  value: String(DEFAULT_VALUE),
  label: "Default",
  description: "Use percentage-based threshold",
};

/** "25K", "200K"; a count that is not a whole thousand is written out ("120,500"). */
export function formatTokens(tokens: number): string {
  return tokens % 1000 === 0 ? `${tokens / 1000}K` : tokens.toLocaleString("en-US");
}

/** `options` with the current value added (in order) when it is not one of them. */
function withCurrent(
  options: ContextOption[],
  current: number,
  extra: (value: number) => ContextOption,
): ContextOption[] {
  const value = String(current);
  if (options.some((option) => option.value === value)) return options;
  const next = [...options];
  const at = next.findIndex((option) => Number(option.value) > current);
  // `Default` (-1) always leads, so a custom value goes before the first larger choice.
  const index = at === -1 ? next.length : at;
  next.splice(index, 0, extra(current));
  return next;
}

function selectView(options: ContextOption[], value: string, fallback: string): ContextSelectView {
  return {
    value,
    options,
    description: options.find((option) => option.value === value)?.description ?? fallback,
  };
}

function percentOptions(current: number): ContextOption[] {
  const choices = PERCENT_CHOICES.map(
    (percent): ContextOption => ({
      value: String(percent),
      label: `${percent}%`,
      ...(PERCENT_NOTES[percent] !== undefined && { description: PERCENT_NOTES[percent] }),
    }),
  );
  return withCurrent([PERCENT_DEFAULT, ...choices], current, (percent) => ({
    value: String(percent),
    label: `${percent}%`,
  }));
}

function tokenOptions(current: number): ContextOption[] {
  const choices = TOKEN_CHOICES.map(
    (tokens): ContextOption => ({ value: String(tokens), label: formatTokens(tokens) }),
  );
  return withCurrent([TOKENS_DEFAULT, ...choices], current, (tokens) => ({
    value: String(tokens),
    label: formatTokens(tokens),
  }));
}

/**
 * When compaction starts on the reference window, following the daemon's precedence: the token
 * limit, then the percentage, then Default (the window less Pi's reserve). A token limit at or
 * above the window never triggers, and a percentage the token limit overrides is named.
 */
export function triggerText(
  settings: ContextCompactionSettings,
  windowTokens: number = REFERENCE_WINDOW_TOKENS,
): string {
  if (!settings.enabled)
    return "Automatic compaction is off; context is only compacted on request.";
  const window = `On a ${formatTokens(windowTokens)} window`;
  if (settings.thresholdTokens !== DEFAULT_VALUE) {
    const limit = formatTokens(settings.thresholdTokens);
    if (settings.thresholdTokens >= windowTokens) {
      return `${window}, a token limit of ${limit} is never reached, so automatic compaction does not start.`;
    }
    const override =
      settings.thresholdPercent === DEFAULT_VALUE
        ? ""
        : `; the token limit overrides the ${settings.thresholdPercent}% threshold`;
    return `${window}, compaction starts at ${limit} tokens${override}.`;
  }
  const start =
    settings.thresholdPercent === DEFAULT_VALUE
      ? windowTokens - DEFAULT_RESERVE_TOKENS
      : Math.floor((windowTokens * settings.thresholdPercent) / 100);
  return `${window}, compaction starts at ${formatTokens(Math.round(start / 1000) * 1000)} tokens.`;
}

/**
 * The view of `settings`, with `pending` (the patch of a save still in flight) laid over it so a
 * change shows at once. `windowTokens` is the window the trigger line is worked out for.
 */
export function contextSettingsView(
  settings: ContextCompactionSettings,
  pending: ContextCompactionSettingsPatch = {},
  windowTokens: number = REFERENCE_WINDOW_TOKENS,
): ContextSettingsView {
  const shown: ContextCompactionSettings = { ...settings, ...pending };
  return {
    enabled: shown.enabled,
    selectsDisabled: !shown.enabled,
    methodOrder: selectView(METHOD_ORDER_OPTIONS, shown.methodOrder, METHOD_ORDER_DESCRIPTION),
    thresholdPercent: selectView(
      percentOptions(shown.thresholdPercent),
      String(shown.thresholdPercent),
      PERCENT_DESCRIPTION,
    ),
    thresholdTokens: selectView(
      tokenOptions(shown.thresholdTokens),
      String(shown.thresholdTokens),
      TOKENS_DESCRIPTION,
    ),
    trigger: triggerText(shown, windowTokens),
  };
}
