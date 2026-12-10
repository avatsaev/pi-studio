import type { ToolCallDetail } from "@av-pi-studio/protocol";
import { describe, expect, it } from "vitest";
import type { ToolRow } from "../../timeline/row-model.js";
import { figureLinks, parseFigure } from "./figure-details.js";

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

function row(
  tool: Partial<Extract<ToolCallDetail, { kind: "tool" }>> = {},
  overrides: Partial<ToolRow> = {},
): ToolRow {
  return {
    kind: "tool",
    id: "row-c1",
    callId: "c1",
    tool: { kind: "tool", name: "show_figure", details: { figure: FIGURE }, ...tool },
    status: "completed",
    ...overrides,
  };
}

describe("parseFigure", () => {
  it("returns the figure of a completed show_figure call", () => {
    expect(parseFigure(row())).toEqual(FIGURE);
  });

  it("keeps unknown fields of the figure (passthrough)", () => {
    const figure = parseFigure(row({ details: { figure: { ...FIGURE, extra: 1 } } }));
    expect(figure).toMatchObject({ title: "Loss curve", extra: 1 });
  });

  it("is null for a running, failed or canceled call", () => {
    for (const status of ["running", "error", "canceled"] as const) {
      expect(parseFigure(row({}, { status }))).toBeNull();
    }
  });

  it("is null for another tool name or another tool kind", () => {
    expect(parseFigure(row({ name: "other_tool" }))).toBeNull();
    const shell: ToolRow = { ...row(), tool: { kind: "shell", command: "ls" } };
    expect(parseFigure(shell)).toBeNull();
  });

  it("is null when the daemon cut the details", () => {
    expect(
      parseFigure(row({ detailsCut: [{ path: "/figure/caption", omittedBytes: 9 }] })),
    ).toBeNull();
  });

  it("is null without details", () => {
    expect(parseFigure(row({ details: undefined }))).toBeNull();
    expect(parseFigure(row({ details: null }))).toBeNull();
  });

  it("is null for version 2", () => {
    expect(parseFigure(row({ details: { figure: { ...FIGURE, version: 2 } } }))).toBeNull();
  });

  it("is null for a shape the schema rejects", () => {
    const { snapshot: _snapshot, ...noSnapshot } = FIGURE;
    expect(parseFigure(row({ details: { figure: noSnapshot } }))).toBeNull();
    expect(parseFigure(row({ details: { figure: { ...FIGURE, sha256: "xyz" } } }))).toBeNull();
    expect(
      parseFigure(row({ details: { figure: { ...FIGURE, mimeType: "image/bmp" } } })),
    ).toBeNull();
    expect(parseFigure(row({ details: { figure: { ...FIGURE, bytes: "1" } } }))).toBeNull();
    expect(parseFigure(row({ details: { picture: FIGURE } }))).toBeNull();
    expect(parseFigure(row({ details: "figure" }))).toBeNull();
  });

  it("is null for a row that is not a tool row", () => {
    expect(parseFigure({ kind: "user", id: "u1", text: "hi" } as never)).toBeNull();
  });
});

describe("figureLinks", () => {
  it("lists the saved script under the script's own name and the three current files", () => {
    const figure = parseFigure(row())!;
    expect(figureLinks(figure)).toEqual({
      saved: [{ label: "Script", name: "plot.py", path: FIGURE.scriptSnapshot }],
      current: [
        { label: "Script", name: "plot.py", path: "/work/plot.py" },
        { label: "Data", name: "run.csv", path: "/work/run.csv" },
        { label: "Source", name: "loss.png", path: "/work/out/loss.png" },
      ],
    });
  });

  it("leaves the saved group empty without a script copy", () => {
    const { scriptSnapshot: _copy, ...noCopy } = FIGURE;
    const links = figureLinks(parseFigure(row({ details: { figure: noCopy } }))!);
    expect(links.saved).toEqual([]);
    expect(links.current.map((l) => l.label)).toEqual(["Script", "Data", "Source"]);
  });

  it("leaves out the current script and the saved copy for a figure without a script", () => {
    const { script: _s, scriptSnapshot: _c, ...noScript } = FIGURE;
    const links = figureLinks(parseFigure(row({ details: { figure: noScript } }))!);
    expect(links.saved).toEqual([]);
    expect(links.current.map((l) => l.label)).toEqual(["Data", "Source"]);
  });

  it("leaves out the data link without data", () => {
    const { data: _d, ...noData } = FIGURE;
    const links = figureLinks(parseFigure(row({ details: { figure: noData } }))!);
    expect(links.current.map((l) => l.label)).toEqual(["Script", "Source"]);
    expect(links.saved).toHaveLength(1);
  });

  it("keeps the saved copy when the current script file is gone", () => {
    const { script: _s, ...noCurrent } = FIGURE;
    const links = figureLinks(parseFigure(row({ details: { figure: noCurrent } }))!);
    expect(links.saved).toEqual([
      { label: "Script", name: "b".repeat(64) + ".py", path: FIGURE.scriptSnapshot },
    ]);
    expect(links.current.map((l) => l.label)).toEqual(["Data", "Source"]);
  });

  it("names Windows paths by their last segment", () => {
    const links = figureLinks(
      parseFigure(row({ details: { figure: { ...FIGURE, source: "C:\\out\\loss.png" } } }))!,
    );
    expect(links.current.at(-1)).toEqual({
      label: "Source",
      name: "loss.png",
      path: "C:\\out\\loss.png",
    });
  });
});
