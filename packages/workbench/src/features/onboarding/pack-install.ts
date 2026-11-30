/**
 * What the onboarding says of the persona's pack install (`swe/features/desktop-onboarding.md` § Behavior,
 * "pack state for the summary and the toast"; P6): the summary's line for a pack state, and the toast
 * a request that settles after the onboarding ended gives. The state itself is
 * `extensions/extensions-presentation.ts#packState`; the request is held by `pack-install-store.ts`.
 * No React.
 */

import { type PackState } from "../extensions/extensions-presentation.js";

export type PackTone = "success" | "warning" | "danger" | "muted";

export interface PackLine {
  text: string;
  tone: PackTone;
  /** Retry (`syncExtensionPacks`) is offered: only after a failure. */
  retry: boolean;
}

const WHAT = "the science tools";

/** The summary's line for the pack's state. */
export function packLine(state: PackState): PackLine {
  switch (state.kind) {
    case "installing":
      return { text: `Installing ${WHAT}…`, tone: "muted", retry: false };
    case "installed":
      return { text: "Installed", tone: "success", retry: false };
    case "not_installed_auto_off":
      return {
        text: "Not installed: automatic installs are off on this daemon",
        tone: "warning",
        retry: false,
      };
    case "failed":
      return { text: `Could not install: ${state.reason}`, tone: "danger", retry: true };
    case "off":
      return { text: "Off", tone: "muted", retry: false };
  }
}

export interface PackToast {
  text: string;
  variant: "success" | "error";
}

/** The toast for a request that settled with `state` after the onboarding ended; `null` when it says nothing. */
export function packToast(state: PackState): PackToast | null {
  if (state.kind === "installed") return { text: `Installed ${WHAT}.`, variant: "success" };
  if (state.kind === "failed") {
    return { text: `Could not install ${WHAT}: ${state.reason}`, variant: "error" };
  }
  return null;
}
