/**
 * McpImportDialog — the Settings → MCP Servers "Paste JSON" import (swe/features/mcp-servers.md
 * § Panel "Paste JSON", D11): a textarea parsed live with `parseMcpImport` (a whole
 * Claude/Cursor-style config or a bare name → entry map), a per-server preview (new / replaces
 * existing with an opt-in checkbox per row / invalid with the mirror's reason), and one Import
 * button that sends a single `mcp_servers_import_request` — the daemon writes every included
 * entry in one write. Also opened from an invalid row's "Replace via Paste JSON", with that
 * server's name pre-filled (`mcpImportReplacePrefill`).
 *
 * A daemon refusal shows inline; `stale` toasts, re-lists and closes the dialog (the shared
 * refusal rule). Parsing and request building live in `mcp-import.ts` (node-tested); this
 * component only holds the pasted text and the user's per-row opt-ins.
 */

import { useState } from "react";
import { Button, Checkbox, Dialog, StatusBadge, TextArea } from "@av-pi-studio/ui-library";
import {
  buildMcpImportRequest,
  hasMcpImportEntries,
  mcpImportStatusLabel,
  reparseMcpImport,
  type McpExistingRef,
  type McpImportRequestPayload,
  type McpImportRow,
} from "./mcp-import.js";
import {
  mcpWriteDialogCloses,
  type McpOperationFailure,
  type McpWriteOutcome,
} from "./use-mcp-servers.js";
import styles from "./McpImportDialog.module.css";

/** An empty textarea is not an error yet; anything unparsable is reported as it is typed. */
function parseErrorOf(text: string, existing: readonly McpExistingRef[]): string | null {
  if (text.trim() === "") return null;
  const parsed = reparseMcpImport(text, existing, []);
  return parsed.ok ? null : parsed.error;
}

function parseRows(text: string, existing: readonly McpExistingRef[]): McpImportRow[] {
  if (text.trim() === "") return [];
  const parsed = reparseMcpImport(text, existing, []);
  return parsed.ok ? parsed.rows : [];
}

export interface McpImportDialogProps {
  /**
   * Text the textarea starts with: empty for the header's Paste JSON, the prefill of the
   * targeted server's name for an invalid row's "Replace via Paste JSON".
   */
  initialText: string;
  /** The listed servers the preview classifies rows against. */
  existing: readonly McpExistingRef[];
  pending: boolean;
  failure: McpOperationFailure | null;
  onImport: (payload: McpImportRequestPayload) => Promise<McpWriteOutcome>;
  onDismissFailure: () => void;
  onOpenChange: (open: boolean) => void;
}

export function McpImportDialog({
  initialText,
  existing,
  pending,
  failure,
  onImport,
  onDismissFailure,
  onOpenChange,
}: McpImportDialogProps) {
  const [text, setText] = useState(initialText);
  const [rows, setRows] = useState<McpImportRow[]>(() => parseRows(initialText, existing));
  const [parseError, setParseError] = useState<string | null>(() =>
    parseErrorOf(initialText, existing),
  );

  function changeText(next: string): void {
    setText(next);
    const error = parseErrorOf(next, existing);
    setParseError(error);
    setRows(error === null ? (parseRows(next, existing) as McpImportRow[]) : []);
  }

  function toggleReplace(name: string, replace: boolean): void {
    setRows((current) =>
      current.map((row) =>
        row.name === name && row.status === "replaces" ? { ...row, replace } : row,
      ),
    );
  }

  async function importRows(): Promise<void> {
    const payload = buildMcpImportRequest(rows);
    const outcome = await onImport(payload);
    // `stale` has already been toasted and re-listed; closing reopens against the fresh hashes.
    if (mcpWriteDialogCloses(outcome)) onOpenChange(false);
  }

  const importable = !pending && parseError === null && hasMcpImportEntries(rows);

  return (
    <Dialog
      open
      onOpenChange={onOpenChange}
      title="Paste JSON"
      width={560}
      footer={
        <>
          <Button size="sm" variant="ghost" disabled={pending} onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            size="sm"
            loading={pending}
            disabled={!importable}
            onClick={() => void importRows()}
          >
            Import
          </Button>
        </>
      }
    >
      <div className={styles.dialog}>
        <TextArea
          className={styles.textarea}
          value={text}
          placeholder={'{ "mcpServers": { … } }'}
          aria-label="Pasted MCP servers JSON"
          spellCheck={false}
          onChange={(e) => changeText(e.target.value)}
        />
        {parseError !== null && (
          <p className={styles.parseError} role="alert">
            {parseError}
          </p>
        )}
        {parseError === null && rows.length > 0 && (
          <div className={styles.preview} aria-label="Import preview">
            {rows.map((row) => (
              <div
                key={row.name}
                className={styles.previewRow}
                data-invalid={row.status === "invalid" || undefined}
              >
                <div className={styles.previewMain}>
                  <span className={styles.previewName} title={row.name}>
                    {row.name}
                  </span>
                  <StatusBadge
                    label={mcpImportStatusLabel(row)}
                    variant={
                      row.status === "new"
                        ? "success"
                        : row.status === "replaces"
                          ? "warning"
                          : "error"
                    }
                  />
                </div>
                {row.status === "replaces" ? (
                  <Checkbox
                    label="Replace existing"
                    checked={row.replace}
                    disabled={pending}
                    onChange={(e) => toggleReplace(row.name, e.target.checked)}
                    aria-label={`Replace ${row.existingName ?? row.name}`}
                  />
                ) : (
                  row.invalidReason && (
                    <span className={styles.invalidReason}>{row.invalidReason}</span>
                  )
                )}
              </div>
            ))}
          </div>
        )}
        {parseError === null && rows.length === 0 && (
          <p className={styles.hint}>
            Paste a config with an “mcpServers” block, or a name → entry map.
          </p>
        )}
        {failure?.operation.kind === "import" && (
          <button
            type="button"
            className={styles.inlineError}
            role="alert"
            title="Dismiss"
            onClick={onDismissFailure}
          >
            {failure.text}
          </button>
        )}
      </div>
    </Dialog>
  );
}
