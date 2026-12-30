/**
 * The form dialog's visible content (swe/features/mcp-servers.md § Panel "Form", findings 1 and
 * 13): a stored secret's input is empty with a placeholder that says one is set, typing into
 * that input replaces it exactly, and an error whose field is collapsed renders in the visible
 * summary. Server-rendered, no jsdom.
 */

import { Children, createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { McpServerView } from "@av-pi-studio/protocol";
import { McpServerFormDialogBody, SecretRowInputs } from "./McpServerFormDialog.js";
import {
  addMcpSecretRow,
  buildMcpSaveRequest,
  initialAddFields,
  initialEditFields,
  updateMcpSecretRow,
  validateMcpForm,
  type McpServerFormState,
} from "./mcp-server-form.js";

function view(overrides: Partial<McpServerView> = {}): McpServerView {
  return {
    name: "local",
    entryHash: "hash",
    transport: "stdio",
    valid: true,
    enabled: true,
    command: "npx",
    ...overrides,
  };
}

function renderBody(fields: McpServerFormState, advancedOpen = false): string {
  const errors = validateMcpForm(fields);
  return renderToStaticMarkup(
    createElement(McpServerFormDialogBody, {
      fields,
      errors,
      advancedOpen,
      onToggleAdvanced: () => {},
      providerAuthData: undefined,
      updateFields: () => {},
      failure: null,
      onDismissFailure: () => {},
    }),
  );
}

function secretValueInput(
  row: Parameters<typeof SecretRowInputs>[0]["row"],
  onValue: (value: string) => void,
) {
  const tree = SecretRowInputs({
    row,
    showColumnLabels: false,
    onKey: () => {},
    onValue,
  }) as ReactElement<{ children: ReactNode }>;
  const nodes = Children.toArray(tree.props.children).filter(isValidElement);
  const valueInput = nodes.find(
    (node) => (node.props as { "aria-label"?: string })["aria-label"] === "Value",
  );
  if (!valueInput) throw new Error("Value input not found");
  return valueInput as ReactElement<{
    value: string;
    placeholder: string;
    onChange: (event: { target: { value: string } }) => void;
  }>;
}

describe("McpServerFormDialogBody (finding 13)", () => {
  it("shows an Advanced field error while Advanced is collapsed", () => {
    const fields = {
      ...initialAddFields(),
      name: "new-server",
      command: "npx",
      timeout: "abc",
    };
    const markup = renderBody(fields, false);
    expect(markup).toContain("Timeout must be a positive number of seconds.");
    expect(markup).toMatch(/role="alert"/);
  });

  it("shows a leftover error of the transport the form does not show", () => {
    const fields = { ...initialAddFields(), name: "new-server", command: "npx" };
    const markup = renderToStaticMarkup(
      createElement(McpServerFormDialogBody, {
        fields,
        errors: { headers: "Enter a name for each value." },
        advancedOpen: true,
        onToggleAdvanced: () => {},
        providerAuthData: undefined,
        updateFields: () => {},
        failure: null,
        onDismissFailure: () => {},
      }),
    );
    expect(markup).toContain("Enter a name for each value.");
  });

  it("renders a stored secret input empty with a placeholder saying it is set", () => {
    const fields = initialEditFields(view({ env: { TOKEN: { kind: "set" } } }));
    const markup = renderBody(fields);
    expect(markup).toContain("Secret is set");
    expect(markup).not.toContain('value="set"');
  });
});

describe("typing into a stored secret's field (finding 1)", () => {
  it("saves exactly what was typed into the env value input", () => {
    let fields = initialEditFields(view({ env: { TOKEN: { kind: "set" } } }));
    const input = secretValueInput(fields.env[0]!, (value) => {
      fields = {
        ...fields,
        env: updateMcpSecretRow(fields.env, 0, { value }),
      };
    });
    expect(input.props.value).toBe("");
    expect(input.props.placeholder.toLowerCase()).toContain("set");

    input.props.onChange({ target: { value: "sk-live-typed" } });
    const result = buildMcpSaveRequest(fields);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.keepSecrets).toBeUndefined();
    expect(result.value.entry.env).toEqual({ TOKEN: "sk-live-typed" });
  });

  it("saves exactly what was typed into a header value input", () => {
    let fields = initialEditFields(
      view({
        name: "remote",
        transport: "http",
        url: "https://mcp.example.com/mcp",
        headers: { Authorization: { kind: "set" } },
      }),
    );
    const input = secretValueInput(fields.headers[0]!, (value) => {
      fields = {
        ...fields,
        headers: updateMcpSecretRow(fields.headers, 0, { value }),
      };
    });
    expect(input.props.value).toBe("");
    expect(input.props.placeholder.toLowerCase()).toContain("set");

    input.props.onChange({ target: { value: "Bearer typed-token" } });
    const result = buildMcpSaveRequest(fields);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.keepSecrets).toBeUndefined();
    expect(result.value.entry.headers).toEqual({ Authorization: "Bearer typed-token" });
  });

  it("keeps the stored secret when the field is left empty", () => {
    const fields = initialEditFields(view({ env: { TOKEN: { kind: "set" } } }));
    const input = secretValueInput(fields.env[0]!, () => {
      throw new Error("typing should not happen");
    });
    expect(input.props.value).toBe("");
    const result = buildMcpSaveRequest(fields);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.keepSecrets).toEqual({ env: ["TOKEN"] });
    expect(result.value.entry.env).toBeUndefined();
  });
});

// Keep the helper import used; a second row's addition also exercises the rows state shape.
describe("secret rows fixture", () => {
  it("adds a blank row without a value", () => {
    const fields = initialEditFields(view({ env: { TOKEN: { kind: "set" } } }));
    expect(addMcpSecretRow(fields.env)).toEqual([
      { key: "TOKEN", value: "", stored: true, originalKey: "TOKEN" },
      { key: "", value: "", stored: false },
    ]);
  });
});
