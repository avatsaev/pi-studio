import { createBrowserHost, type BrowserHostOptions, type WorkbenchHost } from "@av-pi-studio/workbench";

import { type BootSnapshot } from "./boot.js";
import { createDesktopConnection } from "./connection.js";
import { createDesktopDaemons } from "./daemons.js";
import { type Ipc, type IpcEvents } from "./ipc.js";
import { createNativeDialogs, createNativeLinks, createNativeZoom } from "./native.js";
import { createDesktopOnboarding } from "./onboarding.js";
import { createDesktopPreview } from "./preview.js";
import { createDesktopStorage } from "./storage.js";
import { countTransfers, createEngineFiles, createSaveTarget, engineServes } from "./transfers.js";
import { createDesktopUpdates } from "./updates.js";
import { createDesktopUsageData } from "./usage-data.js";

/** A launch with no connect intent and no deep-link source. */
const NO_LAUNCH: WorkbenchHost["launch"] = {
  initialConnect: () => null,
  agentDeepLink: { current: () => null, subscribe: () => () => undefined, consume: () => undefined },
};

/** The browser host with `app`, `storage`, `launch`, `dialogs`, `links`, `preview`, `files` (the engine's, when it serves), `daemons`, `updates`, `usageData`, `onboarding` and `zoom` replaced or added by the desktop's. */
export function createDesktopHost(
  snapshot: BootSnapshot,
  ipc: Ipc & IpcEvents,
  pdf: BrowserHostOptions["pdf"],
  /** Shows a message to the person, once (the app's toast). */
  tell: (text: string) => void,
): WorkbenchHost {
  const log = (message: string, error: unknown): void => console.error(message, error);
  const storage = createDesktopStorage(
    snapshot.storage,
    (key, value) => ipc.invoke("storage_set", { key, value }),
    log,
  );
  const base = createBrowserHost({ app: snapshot.app, pdf, saveTarget: createSaveTarget(ipc) });
  const daemons = createDesktopDaemons(snapshot.daemons, ipc, () => storage.settled(), log, tell);
  return {
    ...base,
    files: countTransfers(engineServes(snapshot) ? createEngineFiles(base.files, ipc, log) : base.files, (count) => {
      ipc.invoke("transfers_set", { count }).catch((error: unknown) => log("transfers_set failed", error));
    }),
    storage,
    dialogs: createNativeDialogs(ipc, log),
    links: createNativeLinks(ipc, log),
    preview: createDesktopPreview(snapshot.preview, ipc, log),
    connection: createDesktopConnection(base.connection, ipc, daemons, log),
    launch: NO_LAUNCH,
    daemons,
    updates: createDesktopUpdates(snapshot.update, ipc, log),
    usageData: createDesktopUsageData(snapshot.usage, ipc),
    onboarding: createDesktopOnboarding(snapshot.onboarding, ipc, storage, log),
    zoom: createNativeZoom(ipc, log),
  };
}
