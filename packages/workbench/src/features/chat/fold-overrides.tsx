/**
 * The reader's own open/close of a tool call, thinking block or answered questionnaire, owned by
 * the timeline (one provider per `Timeline`) instead of by the row. The virtualiser unmounts a row
 * that scrolls far enough away, so a choice kept in the row's own state was lost the moment the
 * reader scrolled off and back. Rows read it with `useFoldOverride`; `null` means the reader has
 * not decided and the timeline's applied default (`timeline/row-folding.ts`) rules.
 *
 * Outside a provider (a row rendered alone) the choice lives in the row, as it used to.
 */

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";

interface FoldOverrides {
  overrides: ReadonlyMap<string, boolean>;
  set: (id: string, open: boolean) => void;
}

const FoldOverridesContext = createContext<FoldOverrides | null>(null);

export function FoldOverridesProvider({ children }: { children: ReactNode }) {
  const [overrides, setOverrides] = useState<ReadonlyMap<string, boolean>>(new Map());
  const set = useCallback((id: string, open: boolean): void => {
    setOverrides((current) => new Map(current).set(id, open));
  }, []);
  const value = useMemo(() => ({ overrides, set }), [overrides, set]);
  return <FoldOverridesContext.Provider value={value}>{children}</FoldOverridesContext.Provider>;
}

/** The reader's choice for row `id` (`null` until made) and how to record one. */
export function useFoldOverride(id: string): [boolean | null, (open: boolean) => void] {
  const shared = useContext(FoldOverridesContext);
  const [local, setLocal] = useState<boolean | null>(null);
  if (shared === null) return [local, setLocal];
  return [shared.overrides.get(id) ?? null, (open) => shared.set(id, open)];
}
