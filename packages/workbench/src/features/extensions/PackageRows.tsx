/**
 * The rows both sections of Settings → Extensions share (swe/features/extension-packs-settings.md
 * § Panel layout): an installed package (short name, detail line, on/off switch, `⋯` menu with
 * Copy source and Uninstall…), a pack entry Pi does not have (its reason as a label, the failure's
 * details on demand), the `⋯` menu itself and a failure note. Text comes from
 * `pi-packages-presentation.ts` and `extensions-layout.ts`.
 */

import { useState } from "react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { ChevronRight, Ellipsis } from "lucide-react";
import { clsx } from "clsx";
import type { ExtensionEntryInfo, PiPackageInfo } from "@av-pi-studio/protocol";
import {
  Icon,
  MenuContent,
  MenuItem,
  MenuSeparator,
  Spinner,
  StatusBadge,
  Switch,
  type StatusBadgeProps,
} from "@av-pi-studio/ui-library";
import { getHost } from "../../host/install.js";
import { entryBadge } from "./extensions-layout.js";
import type { StatusTone } from "./extensions-presentation.js";
import { packageDetail, packageName, type PiPackageOperation } from "./pi-packages-presentation.js";
import type { PiPackageFailure } from "./use-pi-packages.js";
import styles from "./ExtensionsPanel.module.css";

const BADGE_VARIANTS: Readonly<Record<StatusTone, StatusBadgeProps["variant"]>> = {
  success: "success",
  warning: "warning",
  danger: "error",
  muted: "muted",
  neutral: "muted",
};

export interface MenuAction {
  label: string;
  danger?: boolean;
  onSelect: () => void;
}

/** The `⋯` button and its menu; a danger action is set apart below a separator. */
export function MoreMenu({
  label,
  actions,
  disabled,
}: {
  label: string;
  actions: readonly MenuAction[];
  disabled?: boolean;
}) {
  const plain = actions.filter((action) => !action.danger);
  const danger = actions.filter((action) => action.danger);
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild disabled={disabled}>
        <button type="button" className={styles.moreButton} aria-label={label} title={label}>
          <Icon icon={Ellipsis} size="sm" />
        </button>
      </DropdownMenu.Trigger>
      <MenuContent minWidth={170} sideOffset={4} align="end">
        {plain.map((action) => (
          <MenuItem key={action.label} onSelect={action.onSelect}>
            {action.label}
          </MenuItem>
        ))}
        {plain.length > 0 && danger.length > 0 && <MenuSeparator />}
        {danger.map((action) => (
          <MenuItem key={action.label} danger onSelect={action.onSelect}>
            {action.label}
          </MenuItem>
        ))}
      </MenuContent>
    </DropdownMenu.Root>
  );
}

async function copySource(source: string) {
  try {
    await getHost().clipboard.writeText(source);
  } catch {
    await getHost().dialogs.alert("Failed to copy to clipboard.");
  }
}

function copyAction(source: string): MenuAction {
  return { label: "Copy source", onSelect: () => void copySource(source) };
}

/** What every installed-package row needs from the panel's one package-request queue. */
export interface PackageActions {
  operation: PiPackageOperation | null;
  /** The source whose row shows the last failure, if it is listed. */
  failureRow: string | undefined;
  failure: PiPackageFailure | null;
  onSwitch: (pkg: PiPackageInfo, on: boolean) => void;
  onUninstall: (pkg: PiPackageInfo) => void;
  onDismissFailure: () => void;
}

/** An installed package: short name (the source as a tooltip), detail line, switch and menu. */
export function PackageRow({ pkg, actions }: { pkg: PiPackageInfo; actions: PackageActions }) {
  const op = actions.operation?.source === pkg.source ? actions.operation : undefined;
  const checked = op?.kind === "toggle" ? op.enabled : pkg.enabled;
  const busy = actions.operation !== null;
  const { name } = packageName(pkg.source);
  return (
    <div className={styles.row}>
      <div className={styles.rowMain}>
        <div className={styles.rowText}>
          <span className={clsx(styles.rowName, !checked && styles.rowNameOff)} title={pkg.source}>
            {name}
          </span>
          <span className={styles.rowDetail}>{packageDetail(pkg.source, pkg)}</span>
        </div>
        <div className={styles.rowControls}>
          {op?.kind === "remove" ? (
            <span className={styles.busy} role="status">
              <Spinner size="xs" /> Uninstalling…
            </span>
          ) : (
            <>
              {op?.kind === "toggle" && <Spinner size="xs" aria-label="Saving" />}
              <Switch
                checked={checked}
                disabled={busy}
                onCheckedChange={(on) => actions.onSwitch(pkg, on)}
                aria-label={`Load ${name}`}
              />
            </>
          )}
          <MoreMenu
            label={`More for ${name}`}
            disabled={busy}
            actions={[
              copyAction(pkg.source),
              { label: "Uninstall…", danger: true, onSelect: () => actions.onUninstall(pkg) },
            ]}
          />
        </div>
      </div>
      {actions.failure && actions.failureRow === pkg.source && (
        <FailureNote failure={actions.failure} onDismiss={actions.onDismissFailure} />
      )}
    </div>
  );
}

/** A pack entry Pi does not have installed. In an added pack it says why (and opens a failure's
 *  details); in a pack not added it only names the package. */
export function EntryRow({ entry, added }: { entry: ExtensionEntryInfo; added: boolean }) {
  const [open, setOpen] = useState(false);
  const { name } = packageName(entry.source);
  const view = entryBadge(entry.status);
  const lastError = added && entry.status === "failed" ? entry.lastError : undefined;
  return (
    <div className={styles.row}>
      <div className={styles.rowMain}>
        <div className={styles.rowText}>
          <span className={clsx(styles.rowName, !added && styles.rowNameOff)} title={entry.source}>
            {name}
          </span>
          <span className={styles.rowDetail}>{packageDetail(entry.source)}</span>
        </div>
        <div className={styles.rowControls}>
          {lastError ? (
            <button
              type="button"
              className={styles.badgeButton}
              aria-expanded={open}
              onClick={() => setOpen((v) => !v)}
            >
              <StatusBadge label={`${view.label} · Details`} variant="error" />
            </button>
          ) : (
            added && <StatusBadge label={view.label} variant={BADGE_VARIANTS[view.tone]} />
          )}
          <MoreMenu label={`More for ${name}`} actions={[copyAction(entry.source)]} />
        </div>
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

/** A failed request: its sentence (click to dismiss) and pi's output behind "Show details". */
export function FailureNote({
  failure,
  onDismiss,
}: {
  failure: { message: string; details?: string };
  onDismiss: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className={styles.failure} role="alert">
      <button type="button" className={styles.failureText} title="Dismiss" onClick={onDismiss}>
        {failure.message}
      </button>
      {failure.details && (
        <>
          <button
            type="button"
            className={styles.detailsToggle}
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
          >
            <Icon icon={ChevronRight} size="xs" className={open ? styles.chevronOpen : undefined} />
            Show details
          </button>
          {open && <pre className={styles.stderr}>{failure.details}</pre>}
        </>
      )}
    </div>
  );
}
