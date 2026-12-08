/**
 * The thinking row's header text (swe/features/timeline-row-folding.md § Thinking row): `Thinking`,
 * or `Thinking…` while streaming, then ` · N lines` and ` · HH:MM`. Pure so it is tested without a
 * DOM; the time part is rendered separately (dimmed, `RowShell`'s `.metaTime`).
 */

export function reasoningHeaderLabel(streaming: boolean, lineCount: number): string {
  return `${streaming ? "Thinking…" : "Thinking"} · ${lineCount} ${lineCount === 1 ? "line" : "lines"}`;
}
