/**
 * The import dialog's visible content (swe/features/mcp-servers.md § Panel "Paste JSON",
 * findings 11/12 and the hash-bound opt-in): the preview follows the server list, keeps Replace
 * ticks across text edits and temporary invalid rows, unticks when the existing hash changes,
 * and prunes removed rows' ticks after a successful parse. Server-rendered, no DOM.
 */

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { McpImportDialogContent } from "./McpImportDialog.js";
import {
  buildMcpImportRequest,
  mcpImportPreview,
  pruneMcpImportOptIns,
  syncMcpImportOptIns,
  toggleMcpImportReplace,
} from "./mcp-import.js";
import type { McpImportRow } from "./mcp-import.js";

const EXISTING = [{ name: "existing", entryHash: "hash-existing" }];

const PASTED = JSON.stringify({
  mcpServers: {
    filesystem: { command: "npx" },
    existing: { command: "node" },
  },
});

const EDITED = JSON.stringify({
  mcpServers: {
    filesystem: { command: "npx" },
    existing: { command: "node", args: ["server.js"] },
  },
});

function renderContent(
  overrides: Partial<Parameters<typeof McpImportDialogContent>[0]> = {},
): string {
  return renderToStaticMarkup(
    createElement(McpImportDialogContent, {
      text: PASTED,
      existing: EXISTING,
      optedIn: new Map<string, string>(),
      onTextChange: () => {},
      onToggleReplace: () => {},
      pending: false,
      failure: null,
      onDismissFailure: () => {},
      ...overrides,
    }),
  );
}

describe("McpImportDialogContent (findings 11 and 12)", () => {
  it("renders the Replace tick of an opted-in existing row (finding 11)", () => {
    const unticked = renderContent();
    expect(unticked).toContain("Replaces existing");
    expect(unticked).not.toContain('data-checked="true"');

    const ticked = renderContent({
      optedIn: new Map([["existing", "hash-existing"]]),
    });
    expect(ticked).toContain('data-checked="true"');
    expect(ticked).toContain('aria-label="Replace existing"');
  });

  it("keeps the Replace tick of a row that remains when the text is edited (finding 11)", () => {
    const markup = renderContent({
      text: EDITED,
      optedIn: new Map([["existing", "hash-existing"]]),
    });
    expect(markup).toContain("Replaces existing");
    expect(markup).toContain('data-checked="true"');
  });

  it("reclassifies a pasted server when the server list gains it (finding 12)", () => {
    const before = renderContent({ existing: [] });
    expect(before).toContain("New");
    expect(before).not.toContain("Replaces existing");

    const after = renderContent({
      existing: [...EXISTING, { name: "filesystem", entryHash: "hash-filesystem" }],
    });
    expect(after).toContain("Replaces existing");
    expect(after).not.toContain(">New<");
  });

  it("keeps an existing row's tick while another server is added to the list", () => {
    const markup = renderContent({
      optedIn: new Map([["existing", "hash-existing"]]),
      existing: [...EXISTING, { name: "filesystem", entryHash: "hash-filesystem" }],
    });
    expect(markup).toContain('data-checked="true"');
  });

  it("unticks a row whose existing server changed hash while the dialog was open (must-fix 1)", () => {
    const changed = [{ name: "existing", entryHash: "hash-new" }];
    const markup = renderContent({
      optedIn: new Map([["existing", "hash-existing"]]),
      existing: changed,
    });
    expect(markup).toContain("Replaces existing");
    expect(markup).not.toContain('data-checked="true"');

    const preview = mcpImportPreview(
      JSON.stringify({ mcpServers: { existing: { command: "node" } } }),
      changed,
      new Map([["existing", "hash-existing"]]),
    );
    expect(preview.rows[0]).toMatchObject({ status: "replaces", replace: false });
    // Import sends the new hash only after a fresh tick, never with the stale one.
    expect(buildMcpImportRequest(preview.rows)).toEqual({ servers: {}, replace: {} });
  });
});

const replaces = (name: string, hash = "h"): McpImportRow => ({
  name,
  status: "replaces",
  entry: { command: "npx" },
  existingName: name,
  existingEntryHash: hash,
  replace: false,
});

const fresh = (name: string): McpImportRow => ({
  name,
  status: "new",
  entry: { command: "npx" },
  replace: false,
});

describe("pruneMcpImportOptIns (finding 11)", () => {
  it("forgets the tick of a row removed by a successful parse", () => {
    const opted = toggleMcpImportReplace(new Map(), "a", true, "h");
    const pruned = pruneMcpImportOptIns(opted, [replaces("a"), fresh("b")]);
    expect(pruned).toBe(opted);
    const withoutA = pruneMcpImportOptIns(opted, [fresh("b")]);
    expect([...withoutA.keys()]).toEqual([]);
    // A later paste bringing "a" back starts unticked.
    expect(pruneMcpImportOptIns(withoutA, [replaces("a")]).has("a")).toBe(false);
  });

  it("returns the same map when every ticked row remains with the same hash", () => {
    const opted = toggleMcpImportReplace(new Map(), "a", true, "h");
    expect(pruneMcpImportOptIns(opted, [replaces("a")])).toBe(opted);
  });

  it("prunes a tick whose existing server hash changed", () => {
    const opted = toggleMcpImportReplace(new Map(), "a", true, "old-hash");
    const pruned = pruneMcpImportOptIns(opted, [replaces("a", "new-hash")]);
    expect(pruned.has("a")).toBe(false);
  });

  it("keeps the tick while a present row is temporarily invalid (review C)", () => {
    const existing = [{ name: "a", entryHash: "h" }];
    const good = JSON.stringify({
      mcpServers: { a: { command: "npx", exposure: "codemode" } },
    });
    const invalidText = JSON.stringify({
      mcpServers: { a: { command: "npx", exposure: "codemod" } },
    });
    const fixedText = JSON.stringify({
      mcpServers: { a: { command: "npx", exposure: "codemode" } },
    });
    let opted = toggleMcpImportReplace(new Map(), "a", true, "h");
    const previewInvalid = mcpImportPreview(invalidText, existing, opted);
    expect(previewInvalid.rows[0]).toMatchObject({ name: "a", status: "invalid" });

    // Retyping the exposure briefly invalidates the row; the tick stays.
    opted = syncMcpImportOptIns(invalidText, existing, opted);
    expect([...opted.keys()]).toEqual(["a"]);

    // Once valid again the row is still a ticked replaces row.
    const previewAgain = mcpImportPreview(fixedText, existing, opted);
    expect(previewAgain.rows[0]).toMatchObject({ name: "a", status: "replaces", replace: true });
    expect(syncMcpImportOptIns(good, existing, opted)).toBe(opted);

    // A URL retyped through invalid values keeps the tick the same way.
    const urlInvalid = JSON.stringify({ mcpServers: { a: { url: "https://" } } });
    const urlFixed = JSON.stringify({ mcpServers: { a: { url: "https://example.com/mcp" } } });
    const urlExisting = [{ name: "a", entryHash: "h" }];
    let urlOpted = toggleMcpImportReplace(new Map(), "a", true, "h");
    urlOpted = syncMcpImportOptIns(urlInvalid, urlExisting, urlOpted);
    expect([...urlOpted.keys()]).toEqual(["a"]);
    expect(mcpImportPreview(urlFixed, urlExisting, urlOpted).rows[0]).toMatchObject({
      name: "a",
      status: "replaces",
      replace: true,
    });
  });

  it("keeps ticks while the JSON is temporarily invalid, then prunes after a valid parse", () => {
    const opted = toggleMcpImportReplace(new Map(), "existing", true, "hash-existing");
    expect(syncMcpImportOptIns("{nope", EXISTING, opted)).toBe(opted);
    const withoutExisting = JSON.stringify({ mcpServers: { other: { command: "npx" } } });
    expect([...syncMcpImportOptIns(withoutExisting, EXISTING, opted).keys()]).toEqual([]);
    // A later valid paste that contains the name again starts unticked.
    expect([
      ...syncMcpImportOptIns(
        PASTED,
        EXISTING,
        syncMcpImportOptIns(withoutExisting, EXISTING, opted),
      ).keys(),
    ]).toEqual([]);
  });
});
