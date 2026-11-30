/**
 * The provider step's and the summary's decisions about model providers (`swe/features/desktop-onboarding.md`
 * § 4, § Behavior provider step; grill D5, P5): whether the step shows, when Continue is enabled, and the
 * summary's line. The skip rule itself is `onboarding-flow.ts#shouldShowProviderStep`. No React.
 */

import { type ProviderAuthInfo } from "@av-pi-studio/protocol";
import { shouldShowProviderStep } from "./onboarding-flow.js";
import { type PackTone } from "./pack-install.js";

/** The provider list query, as far as the decisions look at it. */
export interface ProviderListView {
  status: "pending" | "error" | "success";
  data: ProviderAuthInfo[] | undefined;
}

/**
 * Whether the step shows: `null` while the list is awaited, `false` without the capability or with a
 * credential already there (P5), `true` for a list with none, and for a list that failed (the step
 * shows the error with Skip).
 */
export function providerStepShows(capable: boolean, list: ProviderListView): boolean | null {
  if (!capable) return false;
  if (list.status === "pending") return null;
  if (list.status === "error") return true;
  return shouldShowProviderStep(true, list.data);
}

/** Continue is enabled once one provider is configured. */
export function providerConfigured(providers: readonly ProviderAuthInfo[] | undefined): boolean {
  return providers?.some((provider) => provider.configured === true) ?? false;
}

export interface ProviderLine {
  text: string;
  tone: PackTone;
}

/** The summary's line for the provider state. */
export function providerLine(capable: boolean, list: ProviderListView): ProviderLine {
  if (!capable) return { text: "Not offered by this daemon", tone: "muted" };
  if (list.status === "pending") return { text: "Checking…", tone: "muted" };
  if (list.status === "error" || list.data === undefined) {
    return { text: "Could not check", tone: "danger" };
  }
  const connected = list.data.filter((provider) => provider.configured === true);
  if (connected.length > 0) {
    return { text: `Connected: ${connected.map((p) => p.name).join(", ")}`, tone: "success" };
  }
  if (list.data.some((provider) => provider.configured === "unknown")) {
    return { text: "Could not confirm a provider", tone: "muted" };
  }
  return {
    text: "None connected. Add one in Settings → Model Providers",
    tone: "warning",
  };
}
