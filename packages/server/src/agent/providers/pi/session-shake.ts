import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";

import { SessionManager } from "@earendil-works/pi-coding-agent";

import {
  ShakeError,
  type ShakeSessionOptions,
  type ShakeSessionResult,
} from "../../provider-contract.js";
import { agentShakeDir, ShakeCapExceededError, writeSpill } from "../../shake-store.js";
import { MANUAL_PRESET, planShake } from "./builtin-extensions/shake/index.js";

/**
 * Manual context shake of a stored Pi session without a Pi process (swe/features/context-shake.md
 * § Manual shake). Pi has no RPC that appends a `context_edit`, so the daemon appends it to the file
 * through the SDK's `SessionManager` while no process is attached (§ Ground truth P1). The work runs
 * in the session file worker thread (`session-file-protocol.ts`).
 *
 * Mirrors Pi internals: the `context_edit` entry the SDK writes and Pi's resume-time projection of it.
 */

/** Custom session entry type a context shake writes last; hydration maps it to a timeline divider. */
export const SHAKE_MARKER_TYPE = "pi-studio-shake";

/** Pi's `estimateTokens` heuristic for text: four characters per token. */
const estimateText = (text: string): number => Math.ceil(text.length / 4);

/**
 * Plan a manual shake of the session file's active branch and apply it. Order: the spill file first,
 * then one `context_edit` per planned edit, the marker last, so a crash midway leaves only edits
 * whose placeholders resolve and no divider for an incomplete shake. Nothing is written when
 * nothing is eligible. Throws a `ShakeError` (`not_shakeable` for a missing file, `cap_exceeded`
 * when the agent's spill folder is full).
 */
export async function shakeSessionFile(
  file: string,
  opts: ShakeSessionOptions,
): Promise<ShakeSessionResult> {
  if (!existsSync(file)) {
    throw new ShakeError("not_shakeable", "not_shakeable: the session has no file yet");
  }
  const manager = SessionManager.open(file);
  const shakeId = randomUUID();
  const spillPath = join(agentShakeDir(opts.home, opts.agentId), `${shakeId}.log`);
  const plan = planShake(manager.getBranch(), MANUAL_PRESET, estimateText, { spillPath });
  if (plan.items.length === 0 || plan.drafts.length === 0) {
    return { outcome: "nothing_to_shake", tokensBefore: plan.tokensBefore };
  }

  try {
    await writeSpill(
      opts.home,
      opts.agentId,
      shakeId,
      plan.items.map(({ label, text }) => ({ label, text })),
    );
  } catch (err) {
    if (err instanceof ShakeCapExceededError) throw new ShakeError("cap_exceeded", err.message);
    throw err;
  }
  for (const draft of plan.drafts) manager.appendContextEdit(draft.targetId, draft.replacement);
  manager.appendCustomEntry(SHAKE_MARKER_TYPE, {
    shakeId,
    auto: false,
    tokensBefore: plan.tokensBefore,
    tokensAfter: plan.tokensAfter,
    regions: plan.items.length,
    spill: spillPath,
  });
  return {
    outcome: "shaken",
    shakeId,
    tokensBefore: plan.tokensBefore,
    tokensAfter: plan.tokensAfter,
    regions: plan.items.length,
  };
}
