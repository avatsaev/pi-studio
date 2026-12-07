/**
 * ExtensionsPanel — the Settings dialog's Extensions category (sprint-160/task-003;
 * swe/features/extension-packs-settings.md E9–E11, § Public contract 4): the connected daemon's
 * packs with their entries' states, a switch per pack (on installs, off confirms then removes),
 * "Sync now", and the result of the last request inline. Data and decisions live in
 * `use-extension-packs.ts` and `extensions-presentation.ts`; this file binds them to the DOM.
 */

import { useState } from "react";
import { ChevronRight } from "lucide-react";
import type { ExtensionEntryInfo, ExtensionPackInfo } from "@av-pi-studio/protocol";
import {
  Button,
  EmptyState,
  Icon,
  Spinner,
  StatusBadge,
  Switch,
  type StatusBadgeProps,
} from "@av-pi-studio/ui-library";
import { getHost } from "../../host/install.js";
import {
  autoSyncNote,
  lastSyncLine,
  statusView,
  type StatusTone,
} from "./extensions-presentation.js";
import {
  controlsDisabled,
  describeOutcome,
  operationLabel,
  switchChecked,
  syncRunningElsewhere,
  turnOffConfirmText,
  useExtensionPackOperations,
  useExtensionPacksQuery,
  type PackOperationResult,
} from "./use-extension-packs.js";
import styles from "./ExtensionsPanel.module.css";

const CORE_PACK_ID = "core";

const BADGE_VARIANTS: Readonly<Record<StatusTone, StatusBadgeProps["variant"]>> = {
  success: "success",
  warning: "warning",
  danger: "error",
  muted: "muted",
  neutral: "muted",
};

export function ExtensionsPanel() {
  const { data, isLoading, isError, error } = useExtensionPacksQuery();
  const ops = useExtensionPackOperations();

  if (isLoading) {
    return (
      <EmptyState>
        <Spinner size="sm" /> Loading extensions…
      </EmptyState>
    );
  }

  if (isError) {
    return (
      <EmptyState className={styles.errorState}>
        {error instanceof Error ? error.message : "Failed to load extensions."}
      </EmptyState>
    );
  }

  if (!data) return null;

  const note = autoSyncNote(data.autoSync);
  const lastSync = lastSyncLine(data.lastSync, new Date());
  const disabled = controlsDisabled(data, ops.operation);

  async function handleSwitch(pack: ExtensionPackInfo, on: boolean) {
    if (!on && !(await getHost().dialogs.confirm(turnOffConfirmText(pack.title)))) return;
    void ops.setPack(data!.selected, pack.id, on);
  }

  return (
    <div className={styles.panel}>
      {(note || lastSync) && (
        <div className={styles.header}>
          {note && <p className={styles.note}>{note}</p>}
          {lastSync && <p className={styles.meta}>{lastSync}</p>}
        </div>
      )}
      {syncRunningElsewhere(data, ops.operation) && (
        <p className={styles.running} role="status">
          <Spinner size="xs" /> A sync is running on this daemon
        </p>
      )}
      <div className={styles.packs}>
        {data.packs.map((pack) => (
          <PackSection
            key={pack.id}
            pack={pack}
            checked={switchChecked(data.selected, pack.id, ops.operation)}
            disabled={disabled}
            busyLabel={operationLabel(pack.id, ops.operation)}
            result={ops.result?.pack === pack.id ? ops.result : undefined}
            onSwitch={(on) => handleSwitch(pack, on)}
            onDismissResult={ops.dismissResult}
          />
        ))}
      </div>
      <div className={styles.footer}>
        <Button
          size="sm"
          variant="outline"
          loading={ops.operation?.kind === "sync"}
          disabled={disabled}
          onClick={() => void ops.syncNow()}
        >
          Sync now
        </Button>
        {ops.operation?.kind === "sync" && (
          <span className={styles.meta}>Syncing… This can take several minutes</span>
        )}
      </div>
      {ops.result && ops.result.pack === undefined && (
        <ResultLines result={ops.result} onDismiss={ops.dismissResult} />
      )}
      <p className={styles.footnote}>Changes apply to newly started agent sessions.</p>
    </div>
  );
}

interface PackSectionProps {
  pack: ExtensionPackInfo;
  checked: boolean;
  disabled: boolean;
  /** "Installing…" / "Removing…" while this pack's own request is in flight. */
  busyLabel: string | undefined;
  result: PackOperationResult | undefined;
  onSwitch: (on: boolean) => void;
  onDismissResult: () => void;
}

function PackSection({
  pack,
  checked,
  disabled,
  busyLabel,
  result,
  onSwitch,
  onDismissResult,
}: PackSectionProps) {
  return (
    <section className={styles.pack}>
      <div className={styles.packHeader}>
        <div className={styles.packTitles}>
          <span className={styles.packTitle}>{pack.title}</span>
          <span className={styles.description}>{pack.description}</span>
        </div>
        {pack.id === CORE_PACK_ID ? (
          <span className={styles.meta}>Always on</span>
        ) : (
          <Switch
            checked={checked}
            disabled={disabled}
            onCheckedChange={onSwitch}
            aria-label={pack.title}
          />
        )}
      </div>
      {busyLabel && (
        <p className={styles.busy} role="status">
          <Spinner size="xs" /> {busyLabel} This can take several minutes
        </p>
      )}
      {result && <ResultLines result={result} onDismiss={onDismissResult} />}
      <div className={styles.entries}>
        {pack.packages.map((entry) => (
          <EntryRow key={entry.identity} entry={entry} />
        ))}
      </div>
    </section>
  );
}

function EntryRow({ entry }: { entry: ExtensionEntryInfo }) {
  const [open, setOpen] = useState(false);
  const view = statusView(entry.status);
  const lastError = entry.status === "failed" ? entry.lastError : undefined;
  return (
    <div className={styles.entry}>
      <div className={styles.entryTop}>
        <span className={styles.source} title={entry.source}>
          {entry.source}
        </span>
        <StatusBadge label={view.label} variant={BADGE_VARIANTS[view.tone]} />
        {lastError && (
          <button
            type="button"
            className={styles.detailsToggle}
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
          >
            <Icon icon={ChevronRight} size="xs" className={open ? styles.chevronOpen : undefined} />
            Details
          </button>
        )}
      </div>
      {lastError && open && (
        <dl className={styles.details}>
          <dt>Reason</dt>
          <dd>{lastError.reason}</dd>
          <dt>Message</dt>
          <dd className={styles.detailMessage}>{lastError.message}</dd>
          <dt>Attempts</dt>
          <dd>{lastError.attempts}</dd>
          <dt>When</dt>
          <dd>{lastError.at}</dd>
        </dl>
      )}
    </div>
  );
}

function ResultLines({
  result,
  onDismiss,
}: {
  result: PackOperationResult;
  onDismiss: () => void;
}) {
  const { lines, failed } = describeOutcome(result.outcome);
  if (lines.length === 0) return null;
  return (
    <button
      type="button"
      className={failed ? styles.resultFailed : styles.result}
      title="Dismiss"
      onClick={onDismiss}
    >
      {lines.map((line, i) => (
        <span key={i}>{line}</span>
      ))}
    </button>
  );
}
