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
 * component only holds the pasted text and the user's per-row opt-ins. The preview is derived on
 * every render from the current text and server list, and opt-ins are pruned only after a
 * successful parse.
 */

import { useEffect, useState } from "react";
import { Button, Checkbox, Dialog, StatusBadge, TextArea } from "@av-pi-studio/ui-library";
import {
  buildMcpImportRequest,
  hasMcpImportEntries,
  mcpImportPreview,
  mcpImportStatusLabel,
  syncMcpImportOptIns,
  toggleMcpImportReplace,
  type McpExistingRef,
  type McpImportOptIns,
  type McpImportRequestPayload,
} from "./mcp-import.js";
import {
  mcpWriteDialogCloses,
  type McpOperationFailure,
  type McpWriteOutcome,
} from "./use-mcp-servers.js";
import styles from "./McpImportDialog.module.css";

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

export interface McpImportDialogContentProps {
  text: string;
  existing: readonly McpExistingRef[];
  optedIn: McpImportOptIns;
  onTextChange: (next: string) => void;
  onToggleReplace: (name: string, replace: boolean, entryHash?: string) => void;
  pending: boolean;
  failure: McpOperationFailure | null;
  onDismissFailure: () => void;
}

/** The dialog's visible content; exported so its preview is testable without a DOM. */
export function McpImportDialogContent({
  text,
  existing,
  optedIn,
  onTextChange,
  onToggleReplace,
  pending,
  failure,
  onDismissFailure,
}: McpImportDialogContentProps) {
  const { rows, parseError } = mcpImportPreview(text, existing, optedIn);
  return (
    <>
      <div className={styles.dialog}>
        <TextArea
          className={styles.textarea}
          value={text}
          placeholder={'{ "mcpServers": { … } }'}
          aria-label="Pasted MCP servers JSON"
          spellCheck={false}
          onChange={(e) => onTextChange(e.target.value)}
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
                    onChange={(e) =>
                      onToggleReplace(row.name, e.target.checked, row.existingEntryHash)
                    }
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
      </div>
      {failure?.operation.kind === "import" && (
        <div className={styles.notices}>
          <button
            type="button"
            className={styles.inlineError}
            role="alert"
            title="Dismiss"
            onClick={onDismissFailure}
          >
            {failure.text}
          </button>
        </div>
      )}
    </>
  );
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
  const [optedIn, setOptedIn] = useState<McpImportOptIns>(() => new Map());
  // Derived on every render from the current text and server list, so a server added while the
  // dialog is open is reclassified and an edit keeps the ticks of the rows that remain.
  const { rows, parseError } = mcpImportPreview(text, existing, optedIn);

  // After a successful parse, forget ticks for rows that are no longer `replaces` entries. While
  // the text is temporarily invalid nothing is pruned, so editing keeps the remaining ticks.
  useEffect(() => {
    setOptedIn((current) => syncMcpImportOptIns(text, existing, current));
  }, [text, existing]);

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
      <McpImportDialogContent
        text={text}
        existing={existing}
        optedIn={optedIn}
        onTextChange={setText}
        onToggleReplace={(name, replace, entryHash) =>
          setOptedIn((current) => toggleMcpImportReplace(current, name, replace, entryHash))
        }
        pending={pending}
        failure={failure}
        onDismissFailure={onDismissFailure}
      />
    </Dialog>
  );
}
