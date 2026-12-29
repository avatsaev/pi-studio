/**
 * Nested `ask_user_question` and `show_figure` rows render their real cards inside their parent
 * tool card (swe/features/mcp-servers.md § Timeline D17/P6, findings 2 and 3). Rendered with
 * react-dom/server, like the other component tests in this package (no jsdom).
 */

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import type { ToolRow } from "../../../timeline/row-model.js";
import { EMPTY_FOLD_STATE } from "../../../timeline/row-folding.js";
import { RowFoldsProvider } from "../use-row-folds.js";
import { ToolCard } from "./ToolCard.js";
import { bindQuestionnaires } from "../../questionnaire/binding.js";
import {
  at,
  MULTI_DIALOG,
  OWNER_ARGUMENTS,
  pendingDialog,
  toolRow,
} from "../../questionnaire/ask-fixtures.js";

const FIGURE = {
  version: 1,
  snapshot: "/home/u/.pi-studio/figures/a1/" + "a".repeat(64) + ".png",
  sha256: "a".repeat(64),
  mimeType: "image/png",
  bytes: 1234,
  width: 640,
  height: 480,
  title: "Loss curve",
  caption: "Loss per step.",
  source: "/work/out/loss.png",
  script: "/work/plot.py",
  scriptSnapshot: "/home/u/.pi-studio/figures/a1/" + "b".repeat(64) + ".py",
  data: "/work/run.csv",
};

function parentRow(status: ToolRow["status"] = "completed"): ToolRow {
  return {
    kind: "tool",
    id: "row-parent",
    callId: "parent",
    tool: { kind: "tool", name: "codemode", arguments: { code: "await api.x()" } },
    status,
    timestamp: new Date(at(-1000)).toISOString(),
  };
}

function foldsOpen(ids: readonly string[]): {
  state: typeof EMPTY_FOLD_STATE;
  setOverride: () => void;
} {
  const applied = new Map(ids.map((id) => [id, true] as const));
  return {
    state: { ...EMPTY_FOLD_STATE, applied, primed: true },
    setOverride: () => {},
  };
}

function renderParentWithChild(
  parent: ToolRow,
  child: ToolRow,
  extra: { questionnaire?: Parameters<typeof ToolCard>[0]["questionnaire"] } = {},
): string {
  const client = new QueryClient();
  const childrenByParent = new Map([[parent.callId, [child]]]);
  return renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client },
      createElement(
        RowFoldsProvider,
        { value: foldsOpen([parent.id, child.id]) },
        createElement(ToolCard, {
          row: parent,
          connector: false,
          children: [child],
          childrenByParent,
          questionnaire: extra.questionnaire,
        }),
      ),
    ),
  );
}

describe("nested tool cards (findings 2 and 3)", () => {
  it("draws a nested ask_user_question form that can be answered", () => {
    const parent = parentRow("running");
    const child = toolRow(
      "c1",
      { name: "ask_user_question", arguments: OWNER_ARGUMENTS },
      { parentCallId: parent.callId },
    );
    const pending = pendingDialog("r1", MULTI_DIALOG, at(5));
    const binding = bindQuestionnaires([parent, child], [pending], []);
    expect(binding.byCallId.get(child.callId)).toMatchObject({ kind: "open" });
    expect(binding.owned.has("r1")).toBe(true);

    const markup = renderParentWithChild(parent, child, {
      questionnaire: {
        agentId: "agent-1",
        views: binding.byCallId,
        autoFocusRequestId: null,
        sessionTitle: "Test session",
      },
    });
    expect(markup).toContain("Which of these tools should we test next?");
    expect(markup).toContain('aria-label="Which of these tools should we test next?"');
    expect(markup).toContain('type="checkbox"');
    expect(markup).toContain("Decline");
  });

  it("shows a nested show_figure as its figure, not a generic folded card", () => {
    const parent = parentRow();
    const child: ToolRow = {
      kind: "tool",
      id: "row-fig",
      callId: "fig",
      parentCallId: parent.callId,
      tool: { kind: "tool", name: "show_figure", details: { figure: FIGURE } },
      status: "completed",
      timestamp: new Date(at(0)).toISOString(),
    };
    const markup = renderParentWithChild(parent, child);
    expect(markup).toContain("Loss curve");
    expect(markup).toContain("Loss per step.");
  });
});
