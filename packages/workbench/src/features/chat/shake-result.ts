/**
 * What `/shake` tells the user when it ends (sprint-191). A shake that removed something is its
 * own divider in the timeline and a failure is the composer's error line (`lastErrorBySession`),
 * so the only outcome needing a toast is a shake that found nothing to remove — nothing was
 * written, so no divider says so.
 */

import { useToastStore } from "@av-pi-studio/ui-library";
import type { ShakeResult } from "../../stores/compaction-store.js";
import { NOTHING_TO_SHAKE_NOTE } from "../workspace/compact-action.js";

export function announceShake(result: ShakeResult): void {
  if (result.ok && result.outcome === "nothing_to_shake") {
    useToastStore.getState().show(NOTHING_TO_SHAKE_NOTE);
  }
}
