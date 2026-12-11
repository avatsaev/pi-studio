/**
 * ModelProvidersPanel — the Settings dialog's Model Providers category (sprint-065/task-003).
 * Two sections: **Custom** (OpenAI-compatible endpoints, `customEndpoint`) on top, then
 * **Built-in** (Pi's providers). Custom rows have `Edit`/`Remove`; while there are none the
 * section is one dashed "Add a custom provider" tile, afterwards an `Add` button in its header.
 * `CustomProviderForm` opens inside the Custom section; the Built-in list stays below it.
 * Built-in rows list `listProviderAuth()` results with an auth-state badge and `Log in`/
 * `Re-login`/`Log out`; the login flow itself is `LoginDialog`'s, handed off through
 * `provider-auth-store.ts`'s `requestLogin`.
 *
 * All server access goes through the SDK methods (`listProviderAuth`/`logoutProvider`/
 * `removeCustomProvider`) — never `client.connection.request` for this family.
 */

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Plus, Server } from "lucide-react";
import type { ProviderAuthInfo } from "@av-pi-studio/protocol";
import { Button, EmptyState, Spinner, StatusBadge } from "@av-pi-studio/ui-library";
import { getHost } from "../../host/install.js";
import { useProviderAuthList } from "../../hooks/use-provider-auth-list.js";
import { useConnectionStore } from "../../lib/connection/connection-store.js";
import { rpcKeys } from "../../lib/connection/rpc-keys.js";
import { providerAuthBadge, providerAuthLoginChoices } from "./provider-auth-presentation.js";
import { useProviderAuthUiStore } from "./provider-auth-store.js";
import { CustomProviderForm } from "./CustomProviderForm.js";
import styles from "./ModelProvidersPanel.module.css";

export function ModelProvidersPanel() {
  const client = useConnectionStore((s) => s.client);
  const queryClient = useQueryClient();
  const pendingLogin = useProviderAuthUiStore((s) => s.pendingLogin);
  const requestLogin = useProviderAuthUiStore((s) => s.requestLogin);

  const [loggingOutId, setLoggingOutId] = useState<string | null>(null);
  const [rowNotes, setRowNotes] = useState<Record<string, string>>({});
  /** The custom-provider form: `{}` adds one, `{ provider }` edits one. Null shows the list. */
  const [form, setForm] = useState<{ provider?: ProviderAuthInfo } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);

  const { data: providers, isLoading, isError, error } = useProviderAuthList();

  async function handleLogout(provider: ProviderAuthInfo) {
    if (!client) return;
    const confirmed = await getHost().dialogs.confirm(
      `Log out of ${provider.name}? Running agents keep working until their current credential use fails.`,
    );
    if (!confirmed) {
      return;
    }
    setRowNotes((notes) => ({ ...notes, [provider.id]: "" }));
    setLoggingOutId(provider.id);
    try {
      const result = await client.logoutProvider(provider.id);
      setRowNotes((notes) => ({
        ...notes,
        [provider.id]: result.stillConfigured
          ? "Removed the stored credential — still configured via an environment variable."
          : "",
      }));
      await queryClient.invalidateQueries({ queryKey: rpcKeys.providerAuthList() });
      void queryClient.invalidateQueries({ queryKey: rpcKeys.providerModelsAll() });
    } finally {
      setLoggingOutId(null);
    }
  }

  async function refreshAfterProviderChange() {
    await queryClient.invalidateQueries({ queryKey: rpcKeys.providerAuthList() });
    void queryClient.invalidateQueries({ queryKey: rpcKeys.providerModelsAll() });
  }

  async function handleRemoveCustom(provider: ProviderAuthInfo) {
    if (!client) return;
    const confirmed = await getHost().dialogs.confirm(
      `Remove ${provider.name}? Its endpoint entry and saved API key are deleted from the daemon host. Running agents that use it keep their current model list.`,
    );
    if (!confirmed) return;
    setNotice(null);
    setRemovingId(provider.id);
    try {
      const result = await client.removeCustomProvider(provider.id);
      if (!result.ok) {
        setNotice(
          `Could not remove ${provider.name}: ${result.message ?? result.error ?? "failed"}`,
        );
      }
      await refreshAfterProviderChange();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : `Could not remove ${provider.name}.`);
    } finally {
      setRemovingId(null);
    }
  }

  if (isLoading) {
    return (
      <EmptyState>
        <Spinner size="sm" /> Loading providers…
      </EmptyState>
    );
  }

  if (isError) {
    return (
      <EmptyState className={styles.errorState}>
        {error instanceof Error ? error.message : "Failed to load providers."}
      </EmptyState>
    );
  }

  const custom = (providers ?? []).filter((p) => p.customEndpoint);
  const builtin = (providers ?? []).filter((p) => !p.customEndpoint);

  return (
    <div className={styles.panel}>
      <section className={styles.section} aria-labelledby="providers-custom">
        <div className={styles.sectionHeader}>
          <h3 id="providers-custom" className={styles.sectionTitle}>
            Custom
          </h3>
          {custom.length > 0 && !form && (
            <Button size="xs" variant="secondary" onClick={() => setForm({})}>
              <Plus size={12} aria-hidden /> Add
            </Button>
          )}
        </div>
        {form ? (
          <div className={styles.formCard}>
            <CustomProviderForm
              provider={form.provider}
              onClose={() => setForm(null)}
              onSaved={(providerName, models) => {
                setForm(null);
                setNotice(
                  `${providerName}: ${models.length} model${models.length === 1 ? "" : "s"} fetched from the endpoint.`,
                );
                void refreshAfterProviderChange();
              }}
            />
          </div>
        ) : custom.length === 0 ? (
          <button type="button" className={styles.addTile} onClick={() => setForm({})}>
            <span className={styles.addTileIcon} aria-hidden>
              <Plus size={14} />
            </span>
            <span className={styles.addTileTitle}>Add a custom provider</span>
            <span className={styles.addTileHint}>Any OpenAI-compatible endpoint</span>
          </button>
        ) : (
          custom.map((provider) => (
            <div key={provider.id} className={styles.row}>
              <div className={styles.rowMain}>
                <span className={styles.customIcon} aria-hidden>
                  <Server size={14} />
                </span>
                <div className={styles.customText}>
                  <span className={styles.name}>{provider.name}</span>
                  <span className={styles.endpoint}>
                    {provider.customEndpoint?.baseUrl} · {provider.customEndpoint?.modelCount} model
                    {provider.customEndpoint?.modelCount === 1 ? "" : "s"}
                  </span>
                </div>
              </div>
              <div className={styles.rowActions}>
                <Button
                  size="xs"
                  variant="secondary"
                  disabled={removingId === provider.id}
                  onClick={() => setForm({ provider })}
                >
                  Edit
                </Button>
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={removingId === provider.id}
                  loading={removingId === provider.id}
                  onClick={() => void handleRemoveCustom(provider)}
                >
                  Remove
                </Button>
              </div>
            </div>
          ))
        )}
        {notice && !form && <div className={styles.notice}>{notice}</div>}
      </section>

      <section className={styles.section} aria-labelledby="providers-builtin">
        <div className={styles.sectionHeader}>
          <h3 id="providers-builtin" className={styles.sectionTitle}>
            Built-in · {builtin.length}
          </h3>
        </div>
        {builtin.length === 0 && <EmptyState>No providers available.</EmptyState>}
        {builtin.map((provider) => {
          const badge = providerAuthBadge(provider);
          const choices = providerAuthLoginChoices(provider);
          const isPending = pendingLogin?.provider === provider.id;
          const rowDisabled = pendingLogin !== null && !isPending;
          const note = rowNotes[provider.id];

          return (
            <div key={provider.id} className={styles.row}>
              <div className={styles.rowMain}>
                <span className={styles.name}>{provider.name}</span>
                {provider.oauthIsSubscription && (
                  <StatusBadge label="Subscription" variant="muted" className={styles.tag} />
                )}
                <StatusBadge label={badge.label} variant={badge.variant} className={styles.tag} />
              </div>
              <div className={styles.rowActions}>
                {isPending ? (
                  <span className={styles.pendingNote}>Logging in…</span>
                ) : (
                  <>
                    {choices.map((choice) => (
                      <Button
                        key={choice.authType}
                        size="xs"
                        variant="secondary"
                        disabled={rowDisabled}
                        onClick={() => requestLogin(provider.id, provider.name, choice.authType)}
                      >
                        {choice.label}
                      </Button>
                    ))}
                    {provider.configured !== false && (
                      <Button
                        size="xs"
                        variant="ghost"
                        disabled={rowDisabled || loggingOutId === provider.id}
                        loading={loggingOutId === provider.id}
                        onClick={() => void handleLogout(provider)}
                      >
                        Log out
                      </Button>
                    )}
                  </>
                )}
              </div>
              {note && <div className={styles.note}>{note}</div>}
            </div>
          );
        })}
      </section>
    </div>
  );
}
