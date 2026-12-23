/**
 * Boot hook: connects once on mount. With a host registry (`host.daemons`) the registry says what
 * to dial (`resolveCurrent`, via `features/daemons/daemons-store.ts#connectCurrent`) and a refusal
 * opens the Daemons screen. Without one it applies the host's launch intent — pre-fills the
 * connection (host/cwd) and connects when the intent says so. In the browser there is an intent
 * only under the developer switch (`host/browser-launch.ts`); a native shell supplies its own.
 */

import { useEffect, useRef } from "react";
import { useDaemonsStore } from "../features/daemons/daemons-store.js";
import { getHost } from "../host/install.js";
import { type ConnectIntent, type WorkbenchHost } from "../host/types.js";
import { type ConnectOptions, useConnectionStore } from "../lib/connection/connection-store.js";
import { useUiStore } from "../stores/ui-store.js";

export interface ConnectIntentDeps {
  setHost(host: string): void;
  setCwd(cwd: string): void;
  /** The connection bar's fields after pre-filling (a missing `url` keeps its current host). */
  fields(): { host: string };
  connect(options: ConnectOptions): void;
}

/** Pre-fill from `intent`, then connect to the bar's fields if it asks to. `null` does nothing. */
export function applyConnectIntent(intent: ConnectIntent | null, deps: ConnectIntentDeps): void {
  if (!intent) return;
  if (intent.url) deps.setHost(intent.url);
  if (intent.cwd) deps.setCwd(intent.cwd);
  if (!intent.connect) return;
  deps.connect({ url: deps.fields().host });
}

export interface ConnectBootDeps extends ConnectIntentDeps {
  /** Connect to the registry's current entry (`useDaemonsStore.connectCurrent`). */
  connectCurrent(): void;
}

/**
 * The boot decision. A host with a registry says what to dial (`resolveCurrent`), and the intent's
 * secret goes to the connection only — the connection bar's host and password fields are not
 * touched. Without one, the launch intent fills the fields as before.
 */
export function bootConnection(
  host: Pick<WorkbenchHost, "launch" | "daemons">,
  deps: ConnectBootDeps,
): void {
  if (host.daemons) deps.connectCurrent();
  else applyConnectIntent(host.launch.initialConnect(), deps);
}

export function useConnectionBoot(): void {
  const ranRef = useRef(false);

  useEffect(() => {
    if (ranRef.current) return;
    ranRef.current = true;
    // The onboarding connected before the shell mounted (its hand-over); dialing again would drop it.
    if (useConnectionStore.getState().status === "open") return;
    const ui = useUiStore.getState();
    bootConnection(getHost(), {
      setHost: ui.setHost,
      setCwd: ui.setCwd,
      fields: () => useUiStore.getState(),
      connect: (options) => void useConnectionStore.getState().connect(options),
      connectCurrent: () => void useDaemonsStore.getState().connectCurrent(),
    });
  }, []);
}
