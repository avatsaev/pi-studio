import { useEffect, useState } from "react";

/** `true` only once `active` has stayed true for `delayMs`; drops back to `false` immediately. Keeps
 * a spinner from flashing for loads that finish quickly. */
export function useDelayedFlag(active: boolean, delayMs: number): boolean {
  const [elapsed, setElapsed] = useState(false);
  useEffect(() => {
    if (!active) {
      setElapsed(false);
      return;
    }
    const timer = setTimeout(() => setElapsed(true), delayMs);
    return () => clearTimeout(timer);
  }, [active, delayMs]);
  return active && elapsed;
}
