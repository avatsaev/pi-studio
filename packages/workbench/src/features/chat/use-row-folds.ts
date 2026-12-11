/**
 * The fold state of a timeline's rows, held in one place: the applied defaults, the dwell and the
 * reader's own choices (`timeline/row-folding.ts` owns every decision). `Timeline` holds it with
 * `useRowFolds` and provides it to its rows; a row reads what it shows with `useRowFold(row.id)`.
 *
 * It lives above the virtualised rows, so a row that scrolls far enough away to unmount comes back
 * as it was, a choice made by hand included.
 */

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import {
  DWELL_MS,
  EMPTY_FOLD_STATE,
  releaseHeld,
  resolveFold,
  setFoldOverride,
  syncFolds,
  type FoldInput,
  type FoldState,
  type RowFold,
} from "../../timeline/row-folding.js";

export interface RowFolds {
  state: FoldState;
  setOverride: (id: string, open: boolean) => void;
}

const RowFoldsContext = createContext<RowFolds | null>(null);

export const RowFoldsProvider = RowFoldsContext.Provider;

/**
 * The fold state for `rows` (the timeline's fold inputs), applied during render (React's
 * derive-state pattern; `syncFolds` returns the same state when nothing changed), so a row never
 * paints in a state it is about to leave. `pinned`: the view follows the tail. `loaded`: the
 * conversation's window holds a snapshot.
 *
 * The dwell: a tool call that appears at the tail is held to its header until no new call has
 * appeared for `DWELL_MS`, so a burst of quick calls reads as a list of lines and only the call the
 * agent stops on opens.
 */
export function useRowFolds(
  rows: readonly (FoldInput & { id: string })[],
  pinned: boolean,
  loaded: boolean,
): RowFolds {
  const [stored, setStored] = useState(EMPTY_FOLD_STATE);
  const state = syncFolds(stored, rows, pinned, loaded);
  if (state !== stored) setStored(state);

  const { held } = state;
  useEffect(() => {
    if (held.size === 0) return;
    const timer = setTimeout(() => setStored(releaseHeld), DWELL_MS);
    return () => clearTimeout(timer);
  }, [held]);

  const setOverride = useCallback(
    (id: string, open: boolean) => setStored((current) => setFoldOverride(current, id, open)),
    [],
  );
  return useMemo(() => ({ state, setOverride }), [state, setOverride]);
}

/** What row `id` shows (`resolveFold`) and how a click changes it. */
export function useRowFold(id: string): RowFold & { setOpen: (open: boolean) => void } {
  const folds = useContext(RowFoldsContext);
  if (folds === null) throw new Error("useRowFold needs a RowFoldsProvider (Timeline)");
  return {
    ...resolveFold(folds.state, id),
    setOpen: (open) => folds.setOverride(id, open),
  };
}
