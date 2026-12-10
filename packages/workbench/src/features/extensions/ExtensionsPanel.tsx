/**
 * ExtensionsPanel — the Settings dialog's Extensions category (sprint-160/task-003;
 * swe/features/extension-packs-settings.md E9–E11, § Public contract 4, § Update, § Panel layout,
 * § Your packages). Two cards: Recommended packs (each pack with Add pack, or Remove pack in its
 * `⋯` menu; its packages listed under it) and Your packages (`YourPackages.tsx`). Every package is
 * shown once (`extensions-layout.ts`) with the same row (`PackageRows.tsx`). "Update all" sits in
 * the header; "Install missing (N)" appears when an added pack has packages Pi lacks. A request
 * that worked shows a toast; a failure stays where it happened.
 */

import { useState } from "react";
import { ChevronRight, RefreshCw } from "lucide-react";
import { clsx } from "clsx";
import { Button, EmptyState, Icon, Spinner } from "@av-pi-studio/ui-library";
import { getHost } from "../../host/install.js";
import { extensionsLayout, packSummary, type PackView } from "./extensions-layout.js";
import { autoSyncNote, lastSyncLine } from "./extensions-presentation.js";
import { EntryRow, FailureNote, MoreMenu, PackageRow, type PackageActions } from "./PackageRows.js";
import { failureRowSource, uninstallConfirmText } from "./pi-packages-presentation.js";
import { prerequisiteLine } from "./prerequisite-line.js";
import { PrerequisiteRows } from "./PrerequisiteRows.js";
import {
  controlsDisabled,
  describeOutcome,
  operationLabel,
  removePackConfirmText,
  syncRunningElsewhere,
  UPDATE_ALL_CONFIRM_TEXT,
  useExtensionPackOperations,
  useExtensionPacksQuery,
  type PackOperationFailure,
} from "./use-extension-packs.js";
import { usePiPackageOperations, usePiPackagesQuery } from "./use-pi-packages.js";
import { YourPackages } from "./YourPackages.js";
import styles from "./ExtensionsPanel.module.css";

const RUNNING_TEXT = {
  sync: "Installing missing packages… This can take several minutes",
  update: "Updating every Pi package… This can take several minutes",
} as const;

export function ExtensionsPanel() {
  const { data, isLoading, isError, error } = useExtensionPacksQuery();
  const piPackages = usePiPackagesQuery();
  const ops = useExtensionPackOperations();
  const pkgOps = usePiPackageOperations();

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

  const packages = piPackages.data?.packages;
  const layout = extensionsLayout(data, packages);
  const note = autoSyncNote(data.autoSync);
  const lastSync = lastSyncLine(data.lastSync, new Date());
  const disabled = controlsDisabled(data, ops.operation);
  const running = ops.operation?.kind === "sync" || ops.operation?.kind === "update";

  async function handleUpdateAll() {
    if (!(await getHost().dialogs.confirm(UPDATE_ALL_CONFIRM_TEXT))) return;
    void ops.updateAll();
  }

  async function handleRemovePack(view: PackView) {
    if (!(await getHost().dialogs.confirm(removePackConfirmText(view.pack.title)))) return;
    void ops.setPack(data!.selected, view.pack.id, false);
  }

  const actions: PackageActions = {
    operation: pkgOps.operation,
    failure: pkgOps.failure,
    failureRow: pkgOps.failure
      ? failureRowSource(pkgOps.failure.operation.source, packages ?? [])
      : undefined,
    onSwitch: (pkg, on) => void pkgOps.setEnabled(pkg.source, on),
    onUninstall: async (pkg) => {
      if (!(await getHost().dialogs.confirm(uninstallConfirmText(pkg)))) return;
      void pkgOps.remove(pkg.source);
    },
    onDismissFailure: pkgOps.clearFailure,
  };

  return (
    <div className={styles.panel}>
      <div className={styles.panelHeader}>
        <p className={styles.subtitle}>
          Pi packages on this daemon. Changes apply to new agent sessions.
        </p>
        <Button
          size="sm"
          variant="outline"
          loading={ops.operation?.kind === "update"}
          disabled={disabled}
          onClick={() => void handleUpdateAll()}
        >
          <Icon icon={RefreshCw} size="xs" /> Update all
        </Button>
      </div>
      {note && <p className={styles.note}>{note}</p>}
      {(running || syncRunningElsewhere(data, ops.operation)) && (
        <p className={styles.running} role="status">
          <Spinner size="xs" />{" "}
          {ops.operation?.kind === "sync" || ops.operation?.kind === "update"
            ? RUNNING_TEXT[ops.operation.kind]
            : "An install or update is running on this daemon"}
        </p>
      )}
      {ops.failure && ops.failure.pack === undefined && (
        <PackFailureNote failure={ops.failure} onDismiss={ops.dismissFailure} />
      )}

      <section className={styles.section} aria-labelledby="recommended-packs-title">
        <div className={styles.sectionHead}>
          <h3 id="recommended-packs-title" className={styles.sectionLabel}>
            Recommended packs
          </h3>
          <div className={styles.sectionAside}>
            {lastSync && <span className={styles.meta}>{lastSync}</span>}
            {layout.missing > 0 && (
              <Button
                size="xs"
                variant="ghost"
                loading={ops.operation?.kind === "sync"}
                disabled={disabled}
                onClick={() => void ops.syncNow()}
              >
                Install missing ({layout.missing})
              </Button>
            )}
          </div>
        </div>
        <div className={styles.card}>
          {layout.packs.map((view) => (
            <PackGroup
              key={view.pack.id}
              view={view}
              disabled={disabled}
              busyLabel={operationLabel(view.pack.id, ops.operation)}
              failure={ops.failure?.pack === view.pack.id ? ops.failure : undefined}
              actions={actions}
              onAdd={() => void ops.setPack(data.selected, view.pack.id, true)}
              onRemove={() => void handleRemovePack(view)}
              onDismissFailure={ops.dismissFailure}
              onRetry={() => void ops.syncNow()}
              retrying={ops.operation?.kind === "sync"}
            />
          ))}
        </div>
      </section>

      <YourPackages
        packages={packages === undefined ? undefined : layout.yours}
        error={
          piPackages.isError
            ? piPackages.error instanceof Error
              ? piPackages.error.message
              : "Failed to load packages."
            : undefined
        }
        actions={actions}
        installing={pkgOps.operation?.kind === "install"}
        onInstall={pkgOps.install}
      />
    </div>
  );
}

interface PackGroupProps {
  view: PackView;
  disabled: boolean;
  /** "Adding…" / "Removing…" while this pack's own request is in flight. */
  busyLabel: string | undefined;
  failure: PackOperationFailure | undefined;
  actions: PackageActions;
  onAdd: () => void;
  onRemove: () => void;
  onDismissFailure: () => void;
  /** "Try again" on a prerequisite: a sync. */
  onRetry: () => void;
  /** The panel's own sync runs. */
  retrying: boolean;
}

/** One pack: a header that opens and closes it (open by itself when something is missing), its
 *  control, a failure of its own request, then its packages. */
function PackGroup({
  view,
  disabled,
  busyLabel,
  failure,
  actions,
  onAdd,
  onRemove,
  onDismissFailure,
  onRetry,
  retrying,
}: PackGroupProps) {
  const [open, setOpen] = useState<boolean | undefined>(undefined);
  const prerequisites = view.added ? (view.pack.prerequisites ?? []) : [];
  const attention = view.attention || prerequisites.some((p) => prerequisiteLine(p).retry);
  const expanded = open ?? attention;
  const listId = `pack-${view.pack.id}-packages`;
  return (
    <div className={styles.pack}>
      <div className={styles.packHeader}>
        <button
          type="button"
          className={styles.packToggle}
          aria-expanded={expanded}
          aria-controls={listId}
          onClick={() => setOpen(!expanded)}
        >
          <Icon
            icon={ChevronRight}
            size="xs"
            className={clsx(styles.chevron, expanded && styles.chevronOpen)}
          />
          <span className={styles.packTitles}>
            <span className={styles.packTitle}>{view.pack.title}</span>
            <span className={styles.packSummary}>{packSummary(view)}</span>
          </span>
        </button>
        <div className={styles.rowControls}>
          {busyLabel ? (
            <span className={styles.busy} role="status">
              <Spinner size="xs" /> {busyLabel}
            </span>
          ) : view.core ? (
            <span className={styles.meta}>Always included</span>
          ) : view.added ? (
            <MoreMenu
              label={`More for ${view.pack.title}`}
              disabled={disabled}
              actions={[{ label: "Remove pack…", danger: true, onSelect: onRemove }]}
            />
          ) : (
            <Button size="sm" variant="outline" disabled={disabled} onClick={onAdd}>
              Add pack
            </Button>
          )}
        </div>
      </div>
      {failure && <PackFailureNote failure={failure} onDismiss={onDismissFailure} />}
      {expanded && (
        <div id={listId} className={styles.packRows}>
          {view.rows.map((row) =>
            view.added && row.pkg ? (
              <PackageRow key={row.entry.identity} pkg={row.pkg} actions={actions} />
            ) : (
              <EntryRow key={row.entry.identity} entry={row.entry} added={view.added} />
            ),
          )}
          <PrerequisiteRows
            prerequisites={prerequisites}
            disabled={disabled}
            retrying={retrying}
            onRetry={onRetry}
          />
        </div>
      )}
    </div>
  );
}

function PackFailureNote({
  failure,
  onDismiss,
}: {
  failure: PackOperationFailure;
  onDismiss: () => void;
}) {
  const { lines } = describeOutcome(failure.outcome);
  return <FailureNote failure={{ message: lines.join("\n") }} onDismiss={onDismiss} />;
}
