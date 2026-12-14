/**
 * The daemon-wide compaction settings (`context_settings_*`), loaded on mount and kept current by
 * the `context_settings_update` broadcast, so a change in another window shows at once. Shared by
 * Settings → Context and the status bar's context meter. Absent (`settings: null`, nothing
 * requested) while the daemon lacks the `contextSettings` capability.
 */

import { useEffect, useRef, useState } from "react";
import type { ContextCompactionSettings } from "@av-pi-studio/protocol";
import { useClient, useConnectionStore } from "../lib/connection/connection-store.js";

export interface ContextSettingsState {
  settings: ContextCompactionSettings | null;
  /** Replace the held value (the answer of a save, which is newer than anything loaded). */
  setSettings: (settings: ContextCompactionSettings) => void;
  /** Why the first load failed; `null` otherwise. */
  loadError: string | null;
}

export function useContextSettings(): ContextSettingsState {
  const client = useClient();
  const supported = useConnectionStore((s) => Boolean(s.serverInfo?.features?.["contextSettings"]));
  const [settings, setSettings] = useState<ContextCompactionSettings | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  // A broadcast that arrives before the first answer is newer than it.
  const updated = useRef(false);

  useEffect(() => {
    if (!client || !supported) return;
    updated.current = false;
    const unsubscribe = client.onContextSettingsUpdate((next) => {
      updated.current = true;
      setSettings(next);
    });
    let live = true;
    client.getContextSettings().then(
      (next) => {
        if (live && !updated.current) setSettings(next);
      },
      (error: unknown) => {
        if (live) setLoadError(error instanceof Error ? error.message : String(error));
      },
    );
    return () => {
      live = false;
      unsubscribe();
    };
  }, [client, supported]);

  return { settings, setSettings, loadError };
}
