/**
 * The add/edit form of a custom OpenAI-compatible provider, shown in place of Model Providers'
 * list. Saving asks the daemon to fetch the endpoint's model list (`<baseUrl>/models`) and write
 * the provider into Pi's `models.json`, so there are no model ids to type. Editing an existing
 * provider fetches the list again; an empty key field keeps the stored key.
 *
 * What is checked and how a failure reads is `custom-provider-form.ts`.
 */

import { useState, type FormEvent } from "react";
import type { ProviderAuthInfo } from "@av-pi-studio/protocol";
import { Button, TextInput } from "@av-pi-studio/ui-library";
import { useConnectionStore } from "../../lib/connection/connection-store.js";
import {
  customProviderSaveError,
  validateCustomProviderFields,
  type CustomProviderFieldErrors,
} from "./custom-provider-form.js";
import styles from "./CustomProviderForm.module.css";

const ID = "custom-provider";

export function CustomProviderForm({
  provider,
  onClose,
  onSaved,
}: {
  /** The custom provider being edited; absent adds one. */
  provider?: ProviderAuthInfo;
  onClose: () => void;
  /** After a successful save, with the endpoint's model ids. */
  onSaved: (providerName: string, models: string[]) => void;
}) {
  const client = useConnectionStore((s) => s.client);
  const [name, setName] = useState(provider?.name ?? "");
  const [baseUrl, setBaseUrl] = useState(provider?.customEndpoint?.baseUrl ?? "");
  const [apiKey, setApiKey] = useState("");
  const [errors, setErrors] = useState<CustomProviderFieldErrors>({});
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (!client || saving) return;
    const fields = { name, baseUrl, apiKey };
    const found = validateCustomProviderFields(fields);
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setSaving(true);
    setFailure(null);
    try {
      const result = await client.saveCustomProvider({
        provider: provider?.id,
        name: name.trim(),
        baseUrl: baseUrl.trim(),
        apiKey: apiKey === "" ? undefined : apiKey,
      });
      if (result.ok) onSaved(name.trim(), result.models ?? []);
      else setFailure(customProviderSaveError(result));
    } catch (err) {
      setFailure(err instanceof Error ? err.message : "Could not save the provider.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className={styles.form} onSubmit={(event) => void handleSubmit(event)}>
      <h3 className={styles.title}>
        {provider ? `Edit ${provider.name}` : "Add a custom OpenAI-compatible provider"}
      </h3>
      <Field id="name" label="Name" error={errors.name}>
        <TextInput
          id={`${ID}-name`}
          value={name}
          placeholder="My lab server"
          autoComplete="off"
          aria-invalid={errors.name !== undefined || undefined}
          onChange={(event) => setName(event.target.value)}
        />
      </Field>
      <Field
        id="base-url"
        label="API base URL"
        hint="The URL that serves /chat/completions and /models, usually ending in /v1."
        error={errors.baseUrl}
      >
        <TextInput
          id={`${ID}-base-url`}
          value={baseUrl}
          placeholder="https://llm.example.com/v1"
          spellCheck={false}
          autoComplete="off"
          aria-invalid={errors.baseUrl !== undefined || undefined}
          onChange={(event) => setBaseUrl(event.target.value)}
        />
      </Field>
      <Field
        id="api-key"
        label="API key"
        hint={
          provider
            ? "Leave empty to keep the saved key."
            : "Optional: leave empty for a server that needs none."
        }
      >
        <TextInput
          id={`${ID}-api-key`}
          type="password"
          value={apiKey}
          placeholder={provider ? "Unchanged" : undefined}
          autoComplete="new-password"
          onChange={(event) => setApiKey(event.target.value)}
        />
      </Field>
      <p className={styles.hint}>
        Saving fetches the model list from the endpoint, so there are no model ids to enter.
      </p>
      {failure && (
        <div className={styles.failure} role="alert">
          {failure}
        </div>
      )}
      <div className={styles.actions}>
        <Button size="sm" variant="secondary" type="button" disabled={saving} onClick={onClose}>
          Cancel
        </Button>
        <Button size="sm" type="submit" loading={saving} disabled={!client}>
          {saving ? "Fetching models…" : provider ? "Save and refresh models" : "Add provider"}
        </Button>
      </div>
    </form>
  );
}

function Field({
  id,
  label,
  hint,
  error,
  children,
}: {
  id: string;
  label: string;
  hint?: string;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={styles.field}>
      <label className={styles.label} htmlFor={`${ID}-${id}`}>
        {label}
      </label>
      {children}
      {hint && <div className={styles.hint}>{hint}</div>}
      {error && (
        <div className={styles.fieldError} role="alert">
          {error}
        </div>
      )}
    </div>
  );
}
