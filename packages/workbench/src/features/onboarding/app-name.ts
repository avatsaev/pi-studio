/**
 * The app's name after the onboarding (`swe/features/desktop-onboarding.md` N2, N3, D34): the persona
 * decides it, "Scientist" renames the app "MolAgent" in the toolbar and the window title, and
 * "Coding" keeps "Pi Studio". Stored by the host (`HostOnboarding.setAppName`), shown by the toolbar
 * through the UI store's `appTitle`.
 */

import { type AppName } from "../../host/types.js";
import { type Persona } from "./onboarding-flow.js";

const APP_NAMES: Record<Persona, AppName> = { coding: "pi-studio", scientist: "molagent" };

const APP_TITLES: Record<AppName, string> = { "pi-studio": "Pi Studio", molagent: "MolAgent" };

/** The name the persona's onboarding ends with. */
export function appNameOf(persona: Persona): AppName {
  return APP_NAMES[persona];
}

/** The toolbar's brand for a name. */
export function appTitleOf(name: AppName): string {
  return APP_TITLES[name];
}
