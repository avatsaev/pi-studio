/**
 * Settings → MCP Servers (sprint-204/task-002 read/list/status surface; sprint-204/task-003
 * dialogs; swe/features/mcp-servers.md § Panel, P7/P8, D6/D10/D11/D14/D20/D21/D22). Header Add
 * and Paste JSON open the task-003 dialogs, a valid row's menu gains Edit, an invalid row's
 * menu offers Replace via Paste JSON, and Remove keeps its Also-sign-out dialog.
 */

import { useId, useState } from "react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { ChevronRight, Ellipsis } from "lucide-react";
import { clsx } from "clsx";
import {
  Button,
  Checkbox,
  Dialog,
  EmptyState,
  Icon,
  MenuContent,
  MenuItem,
  MenuSeparator,
  Spinner,
  StatusBadge,
  Switch,
} from "@av-pi-studio/ui-library";
import { McpImportDialog } from "./McpImportDialog.js";
import { McpServerFormDialog, type McpServerFormTarget } from "./McpServerFormDialog.js";
import { mcpImportReplacePrefill, type McpExistingRef } from "./mcp-import.js";
import { mcpServersView, type McpServerRowView } from "./mcp-servers-view.js";
import type { McpFormTransport } from "./mcp-server-form.js";
import {
  mcpAutoEnableCodemode,
  mcpConfigUnreadable,
  useMcpServerOperations,
  useMcpServersQuery,
  useMcpServerStatusQuery,
  type McpOperation,
  type McpOperationFailure,
} from "./use-mcp-servers.js";
import styles from "./McpServersPanel.module.css";

export function McpServersPanel() {
  const list = useMcpServersQuery();
  const status = useMcpServerStatusQuery();
  const operations = useMcpServerOperations();
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [removeTarget, setRemoveTarget] = useState<McpServerRowView | null>(null);
  const [formTarget, setFormTarget] = useState<McpServerFormTarget | null>(null);
  /** Null = closed; `prefill` names the invalid row a "Replace via Paste JSON" targets. */
  const [importTarget, setImportTarget] = useState<{ prefill?: string } | null>(null);

  if (list.isLoading) {
    return (
      <EmptyState>
        <Spinner size="sm" /> Loading MCP servers…
      </EmptyState>
    );
  }

  if (list.isError) {
    return (
      <EmptyState className={styles.errorState}>
        {list.error instanceof Error ? list.error.message : "Failed to load MCP servers."}
      </EmptyState>
    );
  }

  const data = list.data;
  if (!data) return null;

  const unreadable = mcpConfigUnreadable(data);
  const busy = operations.operation !== null;
  const rows = mcpServersView(data.servers ?? [], status.data);

  function toggleExpanded(name: string): void {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  }

  function rowFailure(name: string): McpOperationFailure | null {
    const failure = operations.failure;
    return failure && "name" in failure.operation && failure.operation.name === name
      ? failure
      : null;
  }

  const existing: McpExistingRef[] = (data.servers ?? []).map((server) => ({
    name: server.name,
    entryHash: server.entryHash,
  }));

  return (
    <div className={styles.panel}>
      <div className={styles.toolbar}>
        <Button
          size="sm"
          disabled={busy || !data.ok}
          onClick={() =>
            setFormTarget({ kind: "add", transport: "stdio" satisfies McpFormTransport })
          }
        >
          Add…
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={busy || !data.ok}
          onClick={() => setImportTarget({})}
        >
          Paste JSON…
        </Button>
      </div>
      <section className={styles.options} aria-label="MCP configuration">
        <div className={styles.optionRow}>
          <div className={styles.optionText}>
            <span className={styles.optionName}>Auto-enable codemode</span>
            <span className={styles.optionDescription}>
              Let Pi expose MCP tools through codemode automatically.
            </span>
          </div>
          <Switch
            checked={mcpAutoEnableCodemode(data)}
            disabled={busy || !data.ok}
            onCheckedChange={(enabled) => void operations.setAutoEnableCodemode(enabled)}
            aria-label="Auto-enable codemode"
          />
        </div>
        <dl className={styles.paths}>
          <dt>Config</dt>
          <dd>
            <code className={styles.path} title={data.configPath}>
              {data.configPath ?? "Unknown"}
            </code>
          </dd>
          <dt>Log</dt>
          <dd>
            <code className={styles.path} title={data.logPath}>
              {data.logPath ?? "Unknown"}
            </code>
          </dd>
        </dl>
      </section>

      {operations.failure?.operation.kind === "options" && (
        <InlineError failure={operations.failure} onDismiss={operations.dismissFailure} />
      )}

      {data.builtinDisabled && (
        <p className={styles.banner} role="status">
          Pi’s built-in MCP extension is disabled (<code>-builtin:mcp</code>). These servers will
          not run until the extension is enabled.
        </p>
      )}

      {!data.ok && (
        <div className={styles.unreadable} role="alert">
          <strong>
            {unreadable
              ? "mcp.json can’t be read. Changes are disabled."
              : "Couldn’t load MCP servers."}
          </strong>
          <span>{data.message ?? data.error ?? "Unknown daemon error."}</span>
          {data.configPath && <code className={styles.unreadablePath}>{data.configPath}</code>}
        </div>
      )}

      {status.isError && (
        <p className={styles.statusError} role="alert">
          {status.error instanceof Error ? status.error.message : "Could not load MCP status."}
        </p>
      )}

      {data.ok && rows.length === 0 ? (
        <EmptyState>No MCP servers configured.</EmptyState>
      ) : (
        data.ok && (
          <section className={styles.servers} aria-label="Configured MCP servers">
            {rows.map((row) => (
              <ServerRow
                key={row.name}
                row={row}
                expanded={expanded.has(row.name)}
                busy={busy}
                operation={operations.operation}
                failure={rowFailure(row.name)}
                onToggleExpanded={() => toggleExpanded(row.name)}
                onEnabledChange={(enabled) => void operations.setEnabled(row.server, enabled)}
                onEdit={() => setFormTarget({ kind: "edit", server: row.server })}
                onTest={() => void operations.test(row.server)}
                onSignOut={() => void operations.signOut(row.server)}
                onRemove={() => setRemoveTarget(row)}
                onReplace={() => setImportTarget({ prefill: row.name })}
                onDismissFailure={operations.dismissFailure}
              />
            ))}
          </section>
        )
      )}

      {removeTarget && (
        <RemoveDialog
          row={removeTarget}
          pending={operations.operation?.kind === "remove"}
          failure={rowFailure(removeTarget.name)}
          onOpenChange={(open) => {
            if (!open && operations.operation?.kind !== "remove") setRemoveTarget(null);
          }}
          onRemove={async (signOut) => {
            const outcome = await operations.remove(removeTarget.server, signOut);
            // A stale dialog owns the old hash; close it so the next Remove uses the row just
            // re-listed by the stale handler. Other failures stay open for correction/retry.
            if (outcome !== "failed") setRemoveTarget(null);
          }}
          onDismissFailure={operations.dismissFailure}
        />
      )}

      {formTarget && (
        <McpServerFormDialog
          target={formTarget}
          existing={existing}
          pending={operations.operation?.kind === "save"}
          failure={operations.failure?.operation.kind === "save" ? operations.failure : null}
          onSave={(payload) => operations.save(payload)}
          onDismissFailure={operations.dismissFailure}
          onOpenChange={(open) => {
            if (!open && operations.operation?.kind !== "save") setFormTarget(null);
          }}
        />
      )}

      {importTarget && (
        <McpImportDialog
          initialText={importTarget.prefill ? mcpImportReplacePrefill(importTarget.prefill) : ""}
          existing={existing}
          pending={operations.operation?.kind === "import"}
          failure={operations.failure?.operation.kind === "import" ? operations.failure : null}
          onImport={(payload) => operations.importServers(payload)}
          onDismissFailure={operations.dismissFailure}
          onOpenChange={(open) => {
            if (!open && operations.operation?.kind !== "import") setImportTarget(null);
          }}
        />
      )}
    </div>
  );
}

interface ServerRowProps {
  row: McpServerRowView;
  expanded: boolean;
  busy: boolean;
  operation: McpOperation | null;
  failure: McpOperationFailure | null;
  onToggleExpanded: () => void;
  onEnabledChange: (enabled: boolean) => void;
  onEdit: () => void;
  onTest: () => void;
  onSignOut: () => void;
  onRemove: () => void;
  onReplace: () => void;
  onDismissFailure: () => void;
}

function ServerRow({
  row,
  expanded,
  busy,
  operation,
  failure,
  onToggleExpanded,
  onEnabledChange,
  onEdit,
  onTest,
  onSignOut,
  onRemove,
  onReplace,
  onDismissFailure,
}: ServerRowProps) {
  const ownOperation = operation && "name" in operation && operation.name === row.name;
  // Hand-written invalid names need not be valid HTML id tokens.
  const detailsId = useId();
  return (
    <article className={styles.serverRow}>
      <div className={styles.rowMain}>
        <button
          type="button"
          className={styles.rowToggle}
          aria-expanded={expanded}
          aria-controls={detailsId}
          onClick={onToggleExpanded}
        >
          <Icon
            icon={ChevronRight}
            size="xs"
            className={clsx(styles.chevron, expanded && styles.chevronOpen)}
          />
          <span className={styles.rowText}>
            <span className={styles.serverName} title={row.name}>
              {row.name}
            </span>
            <span className={styles.transport} title={row.transportSummary}>
              {row.transportSummary || (row.server.transport === "http" ? "HTTP" : "stdio")}
            </span>
          </span>
        </button>
        <div className={styles.rowControls}>
          <StatusBadge label={row.chip.label} variant={row.chip.variant} />
          {ownOperation && <Spinner size="xs" aria-label="Working" />}
          {row.valid && (
            <Switch
              checked={row.enabled}
              disabled={busy}
              onCheckedChange={onEnabledChange}
              aria-label={`Enable ${row.name}`}
            />
          )}
          <RowMenu
            row={row}
            disabled={busy}
            onEdit={onEdit}
            onTest={onTest}
            onSignOut={onSignOut}
            onRemove={onRemove}
            onReplace={onReplace}
          />
        </div>
      </div>

      {row.server.description && <p className={styles.description}>{row.server.description}</p>}
      {row.invalidReason && <p className={styles.invalid}>Invalid entry: {row.invalidReason}</p>}
      {failure && failure.operation.kind !== "remove" && (
        <InlineError failure={failure} onDismiss={onDismissFailure} />
      )}

      {expanded && (
        <div className={styles.details} id={detailsId}>
          {row.tools.length > 0 ? (
            <ul className={styles.tools}>
              {row.tools.map((tool) => (
                <li key={tool.name} className={styles.tool}>
                  <code className={styles.toolName} title={tool.name}>
                    {tool.name}
                  </code>
                  <span className={styles.exposure}>{tool.exposure}</span>
                </li>
              ))}
            </ul>
          ) : (
            row.valid && (
              <p className={styles.detailMuted}>No tools reported by the last status run.</p>
            )
          )}
          {row.resources && <p className={styles.detailMuted}>Resources available.</p>}
          {row.error && (
            <div className={styles.lastError}>
              <span>Last error</span>
              <pre>{row.error}</pre>
            </div>
          )}
          {row.loginHint && (
            <p className={styles.loginHint}>
              Sign in from chat: <code>{row.loginHint}</code>
            </p>
          )}
        </div>
      )}
    </article>
  );
}

function RowMenu({
  row,
  disabled,
  onEdit,
  onTest,
  onSignOut,
  onRemove,
  onReplace,
}: {
  row: McpServerRowView;
  disabled: boolean;
  onEdit: () => void;
  onTest: () => void;
  onSignOut: () => void;
  onRemove: () => void;
  onReplace: () => void;
}) {
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild disabled={disabled}>
        <button
          type="button"
          className={styles.moreButton}
          aria-label={`More for ${row.name}`}
          title={`More for ${row.name}`}
        >
          <Icon icon={Ellipsis} size="sm" />
        </button>
      </DropdownMenu.Trigger>
      <MenuContent minWidth={170} sideOffset={4} align="end">
        {row.valid && <MenuItem onSelect={onEdit}>Edit…</MenuItem>}
        {row.valid && <MenuItem onSelect={onTest}>Test</MenuItem>}
        {row.valid && row.signOutOffered && <MenuItem onSelect={onSignOut}>Sign out</MenuItem>}
        {row.valid && <MenuSeparator />}
        {/* An invalid entry is not form-editable: replace it wholesale through Paste JSON. */}
        {!row.valid && <MenuItem onSelect={onReplace}>Replace via Paste JSON…</MenuItem>}
        <MenuItem danger onSelect={onRemove}>
          Remove…
        </MenuItem>
      </MenuContent>
    </DropdownMenu.Root>
  );
}

function InlineError({
  failure,
  onDismiss,
}: {
  failure: McpOperationFailure;
  onDismiss: () => void;
}) {
  return (
    <button
      type="button"
      className={styles.inlineError}
      role="alert"
      title="Dismiss"
      onClick={onDismiss}
    >
      {failure.text}
    </button>
  );
}

function RemoveDialog({
  row,
  pending,
  failure,
  onOpenChange,
  onRemove,
  onDismissFailure,
}: {
  row: McpServerRowView;
  pending: boolean;
  failure: McpOperationFailure | null;
  onOpenChange: (open: boolean) => void;
  onRemove: (signOut: boolean) => Promise<void>;
  onDismissFailure: () => void;
}) {
  // A fresh mount for each open restores D21's default: ticked whenever P8 offers sign-out.
  const [alsoSignOut, setAlsoSignOut] = useState(row.signOutOffered);
  return (
    <Dialog
      open
      onOpenChange={onOpenChange}
      title={`Remove ${row.name}?`}
      width={440}
      footer={
        <>
          <Button size="sm" variant="ghost" disabled={pending} onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            size="sm"
            variant="destructive"
            loading={pending}
            onClick={() => void onRemove(alsoSignOut)}
          >
            Remove
          </Button>
        </>
      }
    >
      <div className={styles.removeBody}>
        <p className={styles.removeText}>
          This deletes <strong>{row.name}</strong> from <code>mcp.json</code> on the daemon.
        </p>
        {row.signOutOffered && (
          <Checkbox
            label="Also sign out"
            checked={alsoSignOut}
            disabled={pending}
            onChange={(event) => setAlsoSignOut(event.target.checked)}
          />
        )}
        {failure?.operation.kind === "remove" && (
          <InlineError failure={failure} onDismiss={onDismissFailure} />
        )}
      </div>
    </Dialog>
  );
}
