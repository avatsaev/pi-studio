import { describe, expect, it } from "vitest";
import {
  FIGURE_FAILED_TEXT,
  figureAlt,
  figureFrame,
  figureImageView,
  figureLinkGroups,
  figureSaveName,
} from "./figure-view.js";
import { CURRENT_FILES_TOOLTIP } from "./figure-details.js";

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

describe("figureImageView", () => {
  it("is loading while idle or loading", () => {
    expect(figureImageView({ status: "idle" }, FIGURE.snapshot)).toEqual({ kind: "loading" });
    expect(figureImageView({ status: "loading" }, FIGURE.snapshot)).toEqual({ kind: "loading" });
  });

  it("is ready with the object URL", () => {
    expect(figureImageView({ status: "ready", objectUrl: "blob:x" }, FIGURE.snapshot)).toEqual({
      kind: "ready",
      objectUrl: "blob:x",
    });
  });

  it("is failed with the sentence and the snapshot path, whatever the error message", () => {
    expect(figureImageView({ status: "error", message: "nope" }, FIGURE.snapshot)).toEqual({
      kind: "failed",
      message: FIGURE_FAILED_TEXT,
      path: FIGURE.snapshot,
    });
  });
});

describe("figureFrame", () => {
  it("reserves the figure's ratio and limits the width to its natural width", () => {
    expect(figureFrame({ width: 640, height: 480 })).toEqual({
      aspectRatio: "640 / 480",
      maxWidthPx: 640,
    });
  });

  it("narrows a tall figure so its height stays within 480 px", () => {
    expect(figureFrame({ width: 300, height: 900 })).toEqual({
      aspectRatio: "300 / 900",
      maxWidthPx: 160,
    });
  });

  it("keeps the natural width of a wide figure", () => {
    expect(figureFrame({ width: 1600, height: 400 }).maxWidthPx).toBe(1600);
  });

  it("falls back to a fixed ratio and a free width without a size", () => {
    expect(figureFrame({})).toEqual({ aspectRatio: "4 / 3", maxWidthPx: null });
    expect(figureFrame({ width: 640 })).toEqual({ aspectRatio: "4 / 3", maxWidthPx: null });
    expect(figureFrame({ width: 0, height: 0 }).maxWidthPx).toBeNull();
  });
});

describe("figureAlt", () => {
  it("is the title, then the caption", () => {
    expect(figureAlt(FIGURE)).toBe("Loss curve. Loss per step.");
  });

  it("is the title alone without a caption", () => {
    expect(figureAlt({ title: "Loss curve" })).toBe("Loss curve");
  });
});

describe("figureLinkGroups", () => {
  it("shows both groups, the saved script labelled `(saved)` and the current group with its tooltip", () => {
    const [saved, current] = figureLinkGroups(FIGURE);
    expect(saved).toMatchObject({
      heading: "Saved with the figure",
      links: [
        {
          label: "Script",
          name: "plot.py",
          path: FIGURE.scriptSnapshot,
          tabLabel: "plot.py (saved)",
        },
      ],
    });
    expect(saved?.tooltip).toBeUndefined();
    expect(current?.heading).toBe("Current files");
    expect(current?.tooltip).toBe(CURRENT_FILES_TOOLTIP);
    expect(current?.links.map((l) => [l.label, l.name])).toEqual([
      ["Script", "plot.py"],
      ["Data", "run.csv"],
      ["Source", "loss.png"],
    ]);
    expect(current?.links.every((l) => l.tabLabel === undefined)).toBe(true);
  });

  it("shows only the current group when no copy was kept", () => {
    const groups = figureLinkGroups({ ...FIGURE, scriptSnapshot: undefined });
    expect(groups.map((g) => g.heading)).toEqual(["Current files"]);
  });

  it("leaves out links whose path is absent, and a group left empty", () => {
    const groups = figureLinkGroups({
      ...FIGURE,
      script: undefined,
      scriptSnapshot: undefined,
      data: undefined,
    });
    expect(groups).toHaveLength(1);
    expect(groups[0]?.links.map((l) => l.label)).toEqual(["Source"]);
  });
});

describe("figureSaveName", () => {
  const snapshot = "/home/u/.pi-studio/figures/a1/" + "a".repeat(64) + ".png";

  it("is the title with the snapshot's extension", () => {
    expect(figureSaveName({ title: "Loss curve", snapshot })).toBe("Loss curve.png");
  });

  it("replaces separators and reserved characters, so no path can form", () => {
    expect(figureSaveName({ title: "../../etc/passwd", snapshot })).toBe("_.._etc_passwd.png");
    expect(figureSaveName({ title: "a\\b:c*d?", snapshot })).toBe("a_b_c_d_.png");
    expect(figureSaveName({ title: "a\nb\u0000c", snapshot })).toBe("a_b_c.png");
  });

  it("drops leading dots and spaces", () => {
    expect(figureSaveName({ title: " ..hidden", snapshot })).toBe("hidden.png");
  });

  it("keeps at most 100 characters of the title", () => {
    const name = figureSaveName({ title: "x".repeat(250), snapshot });
    expect(name).toBe(`${"x".repeat(100)}.png`);
  });

  it("falls back to the snapshot's name when nothing of the title is left", () => {
    expect(figureSaveName({ title: "...", snapshot })).toBe("a".repeat(64) + ".png");
    expect(figureSaveName({ title: "", snapshot })).toBe("a".repeat(64) + ".png");
  });

  it("has no extension when the snapshot has none", () => {
    expect(figureSaveName({ title: "T", snapshot: "/f/abc" })).toBe("T");
  });
});
