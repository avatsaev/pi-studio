/**
 * ContextSettingsPanel — the Settings dialog's Context category (`swe/features/context-shake.md`
 * § Settings). Present only when the daemon has the `contextSettings` capability
 * (`settings-categories.ts`). Draws `contextSettingsView` for the daemon-wide compaction settings:
 * loaded when the panel opens, saved on every change (the new value shows at once, a failure
 * toasts and reverts) and refreshed by the `context_settings_update` broadcast, so a change in
 * another window shows in an open dialog. The decisions are in `context-settings-view.ts` and
 * `context-settings-actions.ts`.
 */

import { useEffect, useRef, useState } from "react";
import type {
  ContextCompactionSettings,
  ContextCompactionSettingsPatch,
  ContextMethodOrder,
} from "@av-pi-studio/protocol";
import { EmptyState, Select, Spinner, Switch, useToastStore } from "@av-pi-studio/ui-library";
import { useClient } from "../../lib/connection/connection-store.js";
import { saveContextSettings, withoutPatch } from "./context-settings-actions.js";
import {
  contextSettingsView,
  ENABLED_DESCRIPTION,
  type ContextSelectView,
} from "./context-settings-view.js";
import styles from "./ContextSettingsPanel.module.css";

interface SelectRowProps {
  name: string;
  view: ContextSelectView;
  disabled: boolean;
  onChange: (value: string) => void;
}

function SelectRow({ name, view, disabled, onChange }: SelectRowProps) {
  return (
    <div className={styles.row}>
      <div className={styles.rowMain}>
        <span className={styles.name}>{name}</span>
        <span className={styles.description}>{view.description}</span>
      </div>
      <Select
        className={styles.control}
        aria-label={name}
        options={view.options}
        value={view.value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}

export function ContextSettingsPanel() {
  const client = useClient();
  const [settings, setSettings] = useState<ContextCompactionSettings | null>(null);
  const [pending, setPending] = useState<ContextCompactionSettingsPatch>({});
  const [loadError, setLoadError] = useState<string | null>(null);
  // A broadcast that arrives before the first answer is newer than it.
  const updated = useRef(false);

  useEffect(() => {
    if (!client) return;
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
  }, [client]);

  if (loadError) {
    return (
      <p className={styles.description} role="alert">
        Could not load the context settings: {loadError}
      </p>
    );
  }
  if (!settings) {
    return (
      <EmptyState>
        <Spinner size="sm" /> Loading…
      </EmptyState>
    );
  }

  const view = contextSettingsView(settings, pending);

  function save(patch: ContextCompactionSettingsPatch): void {
    if (!client) return;
    void saveContextSettings(client, patch, {
      applyResult: setSettings,
      begin: (started) => setPending((current) => ({ ...current, ...started })),
      end: (ended) => setPending((current) => withoutPatch(current, ended)),
    }).then((message) => {
      if (message) useToastStore.getState().show(message, { variant: "error" });
    });
  }

  return (
    <div className={styles.list}>
      <h3 className={styles.heading}>Compaction</h3>
      <div className={styles.row}>
        <div className={styles.rowMain}>
          <span className={styles.name}>Auto-Compact</span>
          <span className={styles.description}>{ENABLED_DESCRIPTION}</span>
        </div>
        <Switch
          checked={view.enabled}
          disabled={!client}
          onCheckedChange={(enabled) => save({ enabled })}
          aria-label="Auto-Compact"
        />
      </div>
      <SelectRow
        name="Compaction Method Order"
        view={view.methodOrder}
        disabled={view.selectsDisabled}
        onChange={(value) => save({ methodOrder: value as ContextMethodOrder })}
      />
      <SelectRow
        name="Compaction Threshold"
        view={view.thresholdPercent}
        disabled={view.selectsDisabled}
        onChange={(value) => save({ thresholdPercent: Number(value) })}
      />
      <SelectRow
        name="Compaction Token Limit"
        view={view.thresholdTokens}
        disabled={view.selectsDisabled}
        onChange={(value) => save({ thresholdTokens: Number(value) })}
      />
      <p className={styles.trigger} role="status">
        {view.trigger}
      </p>
    </div>
  );
}
