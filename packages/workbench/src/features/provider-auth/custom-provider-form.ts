/**
 * What the custom-provider form checks before it sends, and how a refused or failed save reads.
 * Pure — `CustomProviderForm.tsx` only binds it to the DOM. The daemon checks the same things again
 * (`packages/server/src/agent/provider-auth/custom-providers.ts`); this is for an answer without a
 * round trip.
 */

import type { ProviderCustomSaveResult } from "@av-pi-studio/protocol";

export interface CustomProviderFields {
  name: string;
  baseUrl: string;
  apiKey: string;
}

export type CustomProviderFieldErrors = Partial<Record<"name" | "baseUrl", string>>;

export function validateCustomProviderFields(
  fields: CustomProviderFields,
): CustomProviderFieldErrors {
  const errors: CustomProviderFieldErrors = {};
  if (fields.name.trim() === "") errors.name = "Enter a name.";
  else if (!/[\p{L}\p{N}]/u.test(fields.name)) errors.name = "The name needs a letter or digit.";
  const url = fields.baseUrl.trim();
  if (url === "") {
    errors.baseUrl = "Enter the endpoint's base URL.";
  } else {
    let protocol: string | undefined;
    try {
      protocol = new URL(url).protocol;
    } catch {
      protocol = undefined;
    }
    if (protocol !== "http:" && protocol !== "https:") {
      errors.baseUrl = "Enter an http:// or https:// URL.";
    }
  }
  return errors;
}

/** The sentence shown under the form for a save that was not `ok`. */
export function customProviderSaveError(result: ProviderCustomSaveResult): string {
  const detail = result.message ? ` ${result.message}` : "";
  switch (result.error) {
    case "invalid_name":
      return "Enter a name with at least one letter or digit.";
    case "invalid_base_url":
      return "Enter an http:// or https:// URL.";
    case "provider_exists":
      return result.message ?? "A provider with this name exists; choose another name.";
    case "models_fetch_failed":
      return `Could not fetch the model list.${detail}`;
    case "no_models":
      return `The endpoint listed no models.${detail}`;
    case "models_json_unreadable":
      return `Pi's models.json cannot be read, so it was left unchanged.${detail}`;
    case "write_failed":
      return `Could not write models.json.${detail}`;
    case "key_not_saved":
      return `The provider was added, but its API key could not be saved.${detail} Edit it to enter the key again.`;
    case "unknown_provider":
      return "This provider is no longer a custom provider.";
    default:
      return `Could not save the provider (${result.error ?? "unknown error"}).${detail}`;
  }
}
