/**
 * McpServerFormDialog — the Settings → MCP Servers add/edit form (swe/features/mcp-servers.md
 * § Panel "Form", D7, D10, D22, P2). Transport and name are fixed on an edit (D22); stdio rows
 * are command/args/cwd/env, HTTP rows URL/headers; description and exposure sit above a
 * collapsed Advanced section (timeout, protocol, toolExposure patterns, `auth.provider` from
 * `useProviderAuthList`, HTTP only). A kept stored secret's input is empty and its placeholder
 * says one is set; it is sent in `keepSecrets` unless retyped (D7); references are shown as
 * written; entries with an `oauth` block carry the "custom OAuth client — edit via Paste JSON"
 * note and keep the block on disk.
 *
 * Validation is client-side from the shared mirror (`validateMcpForm`); a daemon refusal shows
 * inline in the dialog, while `stale` toasts, re-lists and closes the dialog against the freshly
 * listed hash. Every field decision lives in `mcp-server-form.ts` (node-tested); this component
 * only holds the typed values — it unmounts when the panel closes it, which drops what was typed.
 */

import { useState, type ReactNode } from "react";
import { ChevronRight, Plus, X } from "lucide-react";
import { Button, Dialog, Icon, Select, TextInput } from "@av-pi-studio/ui-library";
import type { McpServerView, ProviderAuthInfo } from "@av-pi-studio/protocol";
import { useProviderAuthList } from "../../hooks/use-provider-auth-list.js";
import {
  MCP_EXPOSURE_OPTIONS,
  MCP_OAUTH_EDIT_NOTE,
  MCP_PROTOCOL_OPTIONS,
  MCP_SECRETS_NOTE,
  addMcpArg,
  addMcpSecretRow,
  addMcpToolExposureRow,
  buildMcpSaveRequest,
  initialAddFields,
  initialEditFields,
  mcpAuthProviderOptions,
  mcpFormHiddenErrors,
  mcpSecretRowDisplay,
  mcpSecretRowKept,
  mcpSecretRowPlaceholder,
  removeMcpArg,
  removeMcpSecretRow,
  removeMcpToolExposureRow,
  setMcpFormName,
  setMcpFormTransport,
  updateMcpArg,
  updateMcpSecretRow,
  updateMcpToolExposureRow,
  validateMcpForm,
  type McpFormErrors,
  type McpNameRef,
  type McpSavePayload,
  type McpSecretRow,
  type McpServerFormState,
  type McpToolExposureRow,
} from "./mcp-server-form.js";
import type { McpFormTransport } from "./mcp-server-form.js";
import {
  mcpWriteDialogCloses,
  type McpOperationFailure,
  type McpWriteOutcome,
} from "./use-mcp-servers.js";
import styles from "./McpServerFormDialog.module.css";

export type McpServerFormTarget =
  | { kind: "add"; transport: McpFormTransport }
  | { kind: "edit"; server: McpServerView };

export interface McpServerFormDialogProps {
  target: McpServerFormTarget;
  /** The listed servers, for the add form's name-collision check. */
  existing: readonly McpNameRef[];
  pending: boolean;
  failure: McpOperationFailure | null;
  onSave: (payload: McpSavePayload) => Promise<McpWriteOutcome>;
  onDismissFailure: () => void;
  onOpenChange: (open: boolean) => void;
}

export function McpServerFormDialog({
  target,
  existing,
  pending,
  failure,
  onSave,
  onDismissFailure,
  onOpenChange,
}: McpServerFormDialogProps) {
  const [fields, setFields] = useState(() =>
    target.kind === "add" ? initialAddFields(target.transport) : initialEditFields(target.server),
  );
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const providerAuth = useProviderAuthList();

  const editing = target.kind === "edit";
  const errors = validateMcpForm(fields, existing);
  const savable = !pending && Object.keys(errors).length === 0;

  async function save(): Promise<void> {
    const built = buildMcpSaveRequest(fields, existing);
    if (!built.ok) return;
    const outcome = await onSave(built.value);
    // `stale` has already been toasted and re-listed; closing reopens against the fresh hash.
    if (mcpWriteDialogCloses(outcome)) onOpenChange(false);
  }

  return (
    <Dialog
      open
      onOpenChange={onOpenChange}
      title={editing ? `Edit ${target.server.name}` : "Add MCP server"}
      width={520}
      footer={
        <>
          <Button size="sm" variant="ghost" disabled={pending} onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button size="sm" loading={pending} disabled={!savable} onClick={() => void save()}>
            {editing ? "Save changes" : "Add server"}
          </Button>
        </>
      }
    >
      <McpServerFormDialogBody
        fields={fields}
        errors={errors}
        advancedOpen={advancedOpen}
        onToggleAdvanced={() => setAdvancedOpen((open) => !open)}
        providerAuthData={providerAuth.data}
        updateFields={(update) => setFields(update)}
        failure={failure}
        onDismissFailure={onDismissFailure}
      />
    </Dialog>
  );
}

export interface McpServerFormDialogBodyProps {
  fields: McpServerFormState;
  errors: McpFormErrors;
  advancedOpen: boolean;
  onToggleAdvanced: () => void;
  providerAuthData: readonly ProviderAuthInfo[] | undefined;
  updateFields: (update: (current: McpServerFormState) => McpServerFormState) => void;
  failure: McpOperationFailure | null;
  onDismissFailure: () => void;
}

/**
 * The dialog's form content (no Dialog shell), exported so its validation summary and secret
 * inputs are testable without a DOM.
 */
export function McpServerFormDialogBody({
  fields,
  errors,
  advancedOpen,
  onToggleAdvanced,
  providerAuthData,
  updateFields,
  failure,
  onDismissFailure,
}: McpServerFormDialogBodyProps) {
  const editing = fields.source !== undefined;
  const hiddenErrors = mcpFormHiddenErrors(errors, {
    advancedOpen,
    transport: fields.transport,
  });

  function set<K extends keyof McpServerFormState>(key: K, value: McpServerFormState[K]): void {
    updateFields((current) => ({ ...current, [key]: value }));
  }

  const transportFields: ReactNode =
    fields.transport === "stdio" ? (
      <>
        <Field id="mcp-command" label="Command" error={errors.command}>
          <TextInput
            id="mcp-command"
            value={fields.command}
            placeholder="npx"
            onChange={(e) => set("command", e.target.value)}
          />
        </Field>
        <RowsField
          label="Arguments"
          addLabel="Add argument"
          emptyText="No arguments."
          error={errors.args}
          onAdd={() => updateFields((current) => ({ ...current, args: addMcpArg(current.args) }))}
          rows={fields.args.map((arg, index) => (
            <Row key={index} onRemove={() => removeArg(index)}>
              <TextInput
                value={arg}
                aria-label={`Argument ${index + 1}`}
                onChange={(e) => updateArg(index, e.target.value)}
              />
            </Row>
          ))}
        />
        <Field id="mcp-cwd" label="Working directory (cwd)" error={errors.cwd}>
          <TextInput
            id="mcp-cwd"
            value={fields.cwd}
            placeholder="Optional"
            onChange={(e) => set("cwd", e.target.value)}
          />
        </Field>
        <RowsField
          label="Environment (env)"
          addLabel="Add variable"
          emptyText="No environment variables."
          note={MCP_SECRETS_NOTE}
          error={errors.env}
          onAdd={() =>
            updateFields((current) => ({ ...current, env: addMcpSecretRow(current.env) }))
          }
          rows={fields.env.map((row, index) => (
            <Row key={index} onRemove={() => removeEnvRow(index)}>
              <SecretRowInputs
                row={row}
                showColumnLabels={index === 0}
                onKey={(key) =>
                  updateFields((c) => ({
                    ...c,
                    env: updateMcpSecretRow(c.env, index, { key }),
                  }))
                }
                onValue={(value) =>
                  updateFields((c) => ({
                    ...c,
                    env: updateMcpSecretRow(c.env, index, { value }),
                  }))
                }
              />
            </Row>
          ))}
        />
      </>
    ) : (
      <>
        <Field id="mcp-url" label="URL" error={errors.url}>
          <TextInput
            id="mcp-url"
            value={fields.url}
            placeholder="https://mcp.example.com/mcp"
            onChange={(e) => set("url", e.target.value)}
          />
        </Field>
        <RowsField
          label="Headers"
          addLabel="Add header"
          emptyText="No headers."
          note={MCP_SECRETS_NOTE}
          error={errors.headers}
          onAdd={() =>
            updateFields((current) => ({ ...current, headers: addMcpSecretRow(current.headers) }))
          }
          rows={fields.headers.map((row, index) => (
            <Row key={index} onRemove={() => removeHeaderRow(index)}>
              <SecretRowInputs
                row={row}
                showColumnLabels={index === 0}
                onKey={(key) =>
                  updateFields((c) => ({
                    ...c,
                    headers: updateMcpSecretRow(c.headers, index, { key }),
                  }))
                }
                onValue={(value) =>
                  updateFields((c) => ({
                    ...c,
                    headers: updateMcpSecretRow(c.headers, index, { value }),
                  }))
                }
              />
            </Row>
          ))}
        />
      </>
    );

  return (
    <>
      <div className={styles.form}>
        <Field id="mcp-transport" label="Transport">
          <Select
            id="mcp-transport"
            disabled={editing}
            value={fields.transport}
            options={[
              { value: "stdio", label: "stdio (command)" },
              { value: "http", label: "HTTP (url)" },
            ]}
            onChange={(e) =>
              updateFields((c) => setMcpFormTransport(c, e.target.value as McpFormTransport))
            }
          />
        </Field>
        <Field id="mcp-name" label="Name" error={errors.name}>
          <TextInput
            id="mcp-name"
            value={fields.name}
            disabled={editing}
            placeholder="letters, digits, _ and -"
            onChange={(e) => updateFields((c) => setMcpFormName(c, e.target.value))}
          />
        </Field>
        {transportFields}
        <Field id="mcp-description" label="Description" error={errors.description}>
          <TextInput
            id="mcp-description"
            value={fields.description}
            placeholder="Optional"
            onChange={(e) => set("description", e.target.value)}
          />
        </Field>
        <Field id="mcp-exposure" label="Exposure" error={errors.exposure}>
          <Select
            id="mcp-exposure"
            value={fields.exposure}
            options={MCP_EXPOSURE_OPTIONS}
            onChange={(e) => set("exposure", e.target.value as McpServerFormState["exposure"])}
          />
        </Field>

        <button
          type="button"
          className={styles.advancedToggle}
          aria-expanded={advancedOpen}
          onClick={() => onToggleAdvanced()}
        >
          <Icon
            icon={ChevronRight}
            size="xs"
            className={advancedOpen ? styles.chevronOpen : styles.chevron}
          />
          Advanced
        </button>
        {advancedOpen && (
          <div className={styles.advanced}>
            <Field id="mcp-timeout" label="Timeout (seconds)" error={errors.timeout}>
              <TextInput
                id="mcp-timeout"
                value={fields.timeout}
                placeholder="60"
                inputMode="decimal"
                onChange={(e) => set("timeout", e.target.value)}
              />
            </Field>
            <Field id="mcp-protocol" label="Protocol" error={errors.protocol}>
              <Select
                id="mcp-protocol"
                value={fields.protocol}
                options={MCP_PROTOCOL_OPTIONS}
                onChange={(e) => set("protocol", e.target.value)}
              />
            </Field>
            <RowsField
              label="Tool exposure"
              addLabel="Add pattern"
              emptyText="No per-tool exposure."
              error={errors.toolExposure}
              onAdd={() =>
                updateFields((current) => ({
                  ...current,
                  toolExposure: addMcpToolExposureRow(current.toolExposure),
                }))
              }
              rows={fields.toolExposure.map((row, index) => (
                <Row key={index} onRemove={() => removeToolExposureRow(index)}>
                  <TextInput
                    value={row.pattern}
                    placeholder="tool or * pattern"
                    aria-label={`Tool pattern ${index + 1}`}
                    onChange={(e) =>
                      updateFields((c) => ({
                        ...c,
                        toolExposure: updateMcpToolExposureRow(c.toolExposure, index, {
                          pattern: e.target.value,
                        }),
                      }))
                    }
                  />
                  <Select
                    value={row.exposure}
                    aria-label={`Exposure for pattern ${index + 1}`}
                    options={MCP_EXPOSURE_OPTIONS.filter((option) => option.value !== "")}
                    onChange={(e) =>
                      updateFields((c) => ({
                        ...c,
                        toolExposure: updateMcpToolExposureRow(c.toolExposure, index, {
                          exposure: e.target.value as McpToolExposureRow["exposure"],
                        }),
                      }))
                    }
                  />
                </Row>
              ))}
            />
            {fields.transport === "http" && (
              <Field id="mcp-auth-provider" label="Auth provider" error={errors.authProvider}>
                <Select
                  id="mcp-auth-provider"
                  value={fields.authProvider}
                  options={mcpAuthProviderOptions(providerAuthData, fields.authProvider)}
                  onChange={(e) => set("authProvider", e.target.value)}
                />
              </Field>
            )}
          </div>
        )}

        {fields.oauthEditNote && (
          <p className={styles.oauthNote}>
            <span>{MCP_OAUTH_EDIT_NOTE}</span>
            <span className={styles.oauthNoteDetail}>
              The stored <code>oauth</code> block is kept unchanged on disk.
            </span>
          </p>
        )}
      </div>
      {(hiddenErrors.length > 0 || failure?.operation.kind === "save") && (
        <div className={styles.notices}>
          <McpFormErrorSummary messages={hiddenErrors} />
          {failure?.operation.kind === "save" && (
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
      )}
    </>
  );

  function updateArg(index: number, value: string): void {
    updateFields((current) => ({ ...current, args: updateMcpArg(current.args, index, value) }));
  }

  function removeArg(index: number): void {
    updateFields((current) => ({ ...current, args: removeMcpArg(current.args, index) }));
  }

  function removeEnvRow(index: number): void {
    updateFields((current) => ({ ...current, env: removeMcpSecretRow(current.env, index) }));
  }

  function removeHeaderRow(index: number): void {
    updateFields((current) => ({
      ...current,
      headers: removeMcpSecretRow(current.headers, index),
    }));
  }

  function removeToolExposureRow(index: number): void {
    updateFields((current) => ({
      ...current,
      toolExposure: removeMcpToolExposureRow(current.toolExposure, index),
    }));
  }
}

/** Visible reasons whose field is collapsed, hidden or form-wide, so Save never disables silently. */
export function McpFormErrorSummary({ messages }: { messages: readonly string[] }) {
  if (messages.length === 0) return null;
  return (
    <div className={styles.errorSummary} role="alert">
      {messages.map((message, index) => (
        <p key={index}>{message}</p>
      ))}
    </div>
  );
}

/** One labeled field with its validation error (the DaemonForm field pattern). */
function Field({
  id,
  label,
  error,
  children,
}: {
  id: string;
  label: string;
  error?: string;
  children: ReactNode;
}) {
  return (
    <div className={styles.field}>
      <label className={styles.label} htmlFor={id}>
        {label}
      </label>
      {children}
      {error && (
        <div className={styles.fieldError} id={`${id}-error`} role="alert">
          {error}
        </div>
      )}
    </div>
  );
}

/** A labeled list of rows (args, env, headers, toolExposure) with its own add button. */
function RowsField({
  label,
  addLabel,
  emptyText,
  note,
  error,
  onAdd,
  rows,
}: {
  label: string;
  addLabel: string;
  emptyText: string;
  note?: string;
  error?: string;
  onAdd: () => void;
  rows: ReactNode[];
}) {
  return (
    <div className={styles.field}>
      <div className={styles.labelRow}>
        <span className={styles.label}>{label}</span>
        <button type="button" className={styles.addRow} onClick={onAdd}>
          <Icon icon={Plus} size="xs" />
          {addLabel}
        </button>
      </div>
      {rows.length === 0 ? (
        <p className={styles.empty}>{emptyText}</p>
      ) : (
        <div className={styles.rows}>{rows}</div>
      )}
      {note && <p className={styles.note}>{note}</p>}
      {error && (
        <div className={styles.fieldError} role="alert">
          {error}
        </div>
      )}
    </div>
  );
}

function Row({ onRemove, children }: { onRemove: () => void; children: ReactNode }) {
  return (
    <div className={styles.row}>
      <div className={styles.rowInputs}>{children}</div>
      <button
        type="button"
        className={styles.removeRow}
        aria-label="Remove row"
        title="Remove row"
        onClick={onRemove}
      >
        <Icon icon={X} size="xs" />
      </button>
    </div>
  );
}

/** An env/header row: its stored secret shows "set" until retyped (D7), references as written. */
export function SecretRowInputs({
  row,
  showColumnLabels,
  onKey,
  onValue,
}: {
  row: McpSecretRow;
  showColumnLabels: boolean;
  onKey: (key: string) => void;
  onValue: (value: string) => void;
}) {
  const kept = mcpSecretRowKept(row);
  return (
    <>
      <TextInput
        value={row.key}
        placeholder={showColumnLabels ? "Name" : "NAME"}
        aria-label="Name"
        onChange={(e) => onKey(e.target.value)}
      />
      <TextInput
        value={mcpSecretRowDisplay(row)}
        placeholder={mcpSecretRowPlaceholder(row)}
        aria-label="Value"
        className={kept ? styles.keptValue : undefined}
        onChange={(e) => onValue(e.target.value)}
      />
    </>
  );
}
