/**
 * On each connection open, deletes the science step's temporary agents a closed window or a quit left
 * behind (`features/onboarding/science-leftovers.ts`, `swe/features/desktop-onboarding.md` S7). Mounted
 * by the onboarding (the shell is not mounted while it shows) and by the shell's boot sequence, so a
 * leftover goes whichever of the two opens the connection.
 */

import { useEffect } from "react";
import { deleteScienceLeftovers } from "../features/onboarding/science-leftovers.js";
import { useConnectionStore } from "../lib/connection/connection-store.js";

export function useScienceLeftovers(): void {
  const client = useConnectionStore((s) => s.client);
  const status = useConnectionStore((s) => s.status);

  useEffect(() => {
    if (status !== "open" || !client) return;
    void deleteScienceLeftovers(client);
  }, [status, client]);
}
