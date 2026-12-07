import { type HostOnboarding, type OnboardingStage, type OnboardingView } from "@av-pi-studio/workbench";

import { isRecord } from "./daemons-view.js";
import { type Ipc, type IpcEvents } from "./ipc.js";
import { type DesktopStorage } from "./storage.js";

/** The event the app emits when the Help menu's "Show the Welcome Tour" is clicked (no payload). */
export const TOUR_EVENT = "onboarding_tour";

const STAGES: readonly string[] = ["new", "existing", "done"];

/** The codes the onboarding commands refuse with (`swe/features/desktop-onboarding.md` § 2; `write_failed` and `unknown_name`: `onboarding_app_name`). */
const REFUSALS: readonly string[] = ["done", "not_found", "busy", "write_failed", "unknown_name"];

/** What an onboarding call rejects with when the app refused it with one of the spec's codes. */
export class HostOnboardingError extends Error {
  readonly code: string;

  constructor(code: string) {
    super(code);
    this.name = "OnboardingError";
    this.code = code;
  }
}

/** The view `boot` carried, or `null` when it is not the expected shape. */
export function parseOnboardingView(value: unknown): OnboardingView | null {
  if (!isRecord(value)) return null;
  const { stage, forced, localDownloadBytes } = value;
  if (typeof stage !== "string" || !STAGES.includes(stage)) return null;
  if (typeof forced !== "boolean") return null;
  if (localDownloadBytes !== undefined && (!Number.isSafeInteger(localDownloadBytes) || (localDownloadBytes as number) < 0)) {
    return null;
  }
  return {
    stage: stage as OnboardingStage,
    forced,
    ...(localDownloadBytes !== undefined && { localDownloadBytes: localDownloadBytes as number }),
  };
}

/** The workbench keys `onboarding_select` answered with, or `null` when the answer is not `{ storage: { [key]: string } }`. */
export function parseSelectedStorage(value: unknown): Record<string, string> | null {
  if (!isRecord(value) || !isRecord(value.storage)) return null;
  const { storage } = value;
  return Object.values(storage).every((v) => typeof v === "string") ? (storage as Record<string, string>) : null;
}

/** A `HostOnboardingError` for a command's error text when it is one of the refusal codes, else a plain `Error`. */
function failureOf(error: unknown): Error {
  const text = typeof error === "string" ? error : error instanceof Error ? error.message : undefined;
  if (text !== undefined && REFUSALS.includes(text)) return new HostOnboardingError(text);
  if (error instanceof Error) return error;
  return new Error(text ?? "The app host refused the request.");
}

async function ask(ipc: Ipc, command: string, args: Record<string, unknown>): Promise<unknown> {
  try {
    return await ipc.invoke(command, args);
  } catch (error) {
    throw failureOf(error);
  }
}

/** The first-run onboarding: the view from `boot`, finished by `onboarding_finish`; the other calls are the app's commands. */
export function createDesktopOnboarding(
  boot: OnboardingView,
  ipc: Ipc & IpcEvents,
  storage: DesktopStorage,
  log: (message: string, error: unknown) => void,
): HostOnboarding {
  let view = boot;
  return {
    current: () => view,
    async setAttempt(id) {
      await ask(ipc, "onboarding_attempt", { id });
    },
    async select(id) {
      const answer = await ask(ipc, "onboarding_select", { id });
      const keys = parseSelectedStorage(answer);
      if (!keys) throw new Error("The app host answered onboarding_select with an unexpected shape.");
      storage.adopt(keys);
    },
    async finish() {
      await ask(ipc, "onboarding_finish", {});
      view = { ...view, stage: "done" };
    },
    async setAppName(name) {
      await ask(ipc, "onboarding_app_name", { name });
    },
    onTourRequest(listener) {
      let active = true;
      let stop: (() => void) | undefined;
      ipc
        .listen(TOUR_EVENT, () => listener())
        .then((off) => {
          if (active) stop = off;
          else off();
        })
        .catch((error: unknown) => log("listen onboarding_tour failed", error));
      return () => {
        active = false;
        stop?.();
        stop = undefined;
      };
    },
  };
}
