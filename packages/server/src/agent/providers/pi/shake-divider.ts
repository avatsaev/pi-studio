import type { AgentStreamEvent } from "@av-pi-studio/protocol";

/**
 * The timeline divider a `pi-studio-shake` marker entry stands for (swe/features/context-shake.md § Timeline and
 * UI). One mapping serves both ways the daemon learns of a shake it did not run itself: hydration of the session
 * file after a restart, and the live `entry_appended` Pi sends when the maintenance extension commits an automatic
 * shake. `compactionId` is the shake's own id in both, so a client upserting by it shows one row.
 */

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

/**
 * The completed `compaction` row for a marker whose entry id is `entryId` and whose payload is `data`
 * (`{shakeId, auto?, tokensBefore?, tokensAfter?, regions?}`): `method: "shake"`, reason `threshold` for an
 * automatic shake and `manual` otherwise. `null` when the marker names no id at all.
 */
export function shakeDividerEvent(
  entryId: string | undefined,
  data: unknown,
): AgentStreamEvent | null {
  const fields = asRecord(data);
  const compactionId = typeof fields.shakeId === "string" ? fields.shakeId : entryId;
  if (compactionId === undefined) return null;
  return {
    kind: "compaction",
    phase: "completed",
    compactionId,
    method: "shake",
    reason: fields.auto === true ? "threshold" : "manual",
    ...(typeof fields.tokensBefore === "number" ? { tokensBefore: fields.tokensBefore } : {}),
    ...(typeof fields.tokensAfter === "number" ? { estimatedTokensAfter: fields.tokensAfter } : {}),
    ...(typeof fields.regions === "number" ? { regions: fields.regions } : {}),
  };
}
