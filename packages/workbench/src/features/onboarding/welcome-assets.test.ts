import { readFileSync, readdirSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { WELCOME_STEPS } from "./onboarding-flow.js";
import {
  WELCOME_SCREENS,
  type WelcomeKeyInput,
  type WelcomeKeyTarget,
  welcomeImageSources,
  welcomeKeyAction,
} from "./welcome-screens.js";

// The welcome images' budget (O16): each file at most 400 KiB, all together at most 2 MiB.
const FILE_BUDGET = 400 * 1024;
const TOTAL_BUDGET = 2 * 1024 * 1024;
const STILL_WIDTH = 1440;
const STILL_HEIGHT = 810;

interface AssetFile {
  name: string;
  bytes: number;
}

function budgetProblems(files: readonly AssetFile[]): string[] {
  const problems = files
    .filter((file) => file.bytes > FILE_BUDGET)
    .map((file) => `${file.name} is ${file.bytes} bytes, over ${FILE_BUDGET}`);
  const total = files.reduce((sum, file) => sum + file.bytes, 0);
  if (total > TOTAL_BUDGET) problems.push(`the files total ${total} bytes, over ${TOTAL_BUDGET}`);
  return problems;
}

/** The pixel size a WebP file declares: lossless (`VP8L`), extended (`VP8X`) or lossy (`VP8 `). */
function webpSize(file: Buffer): { width: number; height: number } {
  expect(file.toString("ascii", 0, 4)).toBe("RIFF");
  expect(file.toString("ascii", 8, 12)).toBe("WEBP");
  const chunk = file.toString("ascii", 12, 16);
  const data = 20;
  if (chunk === "VP8L") {
    expect(file[data]).toBe(0x2f);
    const bits = file.readUInt32LE(data + 1);
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
  }
  if (chunk === "VP8X") {
    return { width: file.readUIntLE(data + 4, 3) + 1, height: file.readUIntLE(data + 7, 3) + 1 };
  }
  expect(chunk).toBe("VP8 ");
  return {
    width: file.readUInt16LE(data + 6) & 0x3fff,
    height: file.readUInt16LE(data + 8) & 0x3fff,
  };
}

const assetsDir = fileURLToPath(new URL("./assets/", import.meta.url));
const assetNames = readdirSync(assetsDir);
const assetFiles: AssetFile[] = assetNames.map((name) => ({
  name,
  bytes: statSync(join(assetsDir, name)).size,
}));

describe("welcome image budget (O16)", () => {
  it("finds the images it is meant to bound", () => {
    expect(assetNames.length).toBeGreaterThanOrEqual(WELCOME_STEPS.length);
    expect(assetNames.every((name) => name.endsWith(".webp"))).toBe(true);
  });

  it("keeps every file at most 400 KiB and all of them at most 2 MiB", () => {
    expect(budgetProblems(assetFiles)).toEqual([]);
  });

  it("reports a file over the budget and a total over the budget", () => {
    const small = { name: "a.webp", bytes: 1000 };
    expect(budgetProblems([small, { name: "big.webp", bytes: FILE_BUDGET }])).toEqual([]);
    expect(budgetProblems([small, { name: "big.webp", bytes: FILE_BUDGET + 1 }])).toEqual([
      `big.webp is ${FILE_BUDGET + 1} bytes, over ${FILE_BUDGET}`,
    ]);
    const six = Array.from({ length: 6 }, (_, i) => ({ name: `s${i}.webp`, bytes: FILE_BUDGET }));
    expect(budgetProblems(six)).toEqual([
      `the files total ${6 * FILE_BUDGET} bytes, over ${TOTAL_BUDGET}`,
    ]);
  });

  it("stores each image at 1440 × 810", () => {
    for (const name of assetNames) {
      expect({ name, ...webpSize(readFileSync(join(assetsDir, name))) }).toEqual({
        name,
        width: STILL_WIDTH,
        height: STILL_HEIGHT,
      });
    }
  });
});

describe("WELCOME_SCREENS", () => {
  it("has one screen per welcome step, in order", () => {
    expect(WELCOME_SCREENS.map((screen) => screen.step)).toEqual([...WELCOME_STEPS]);
  });

  it("gives each screen a headline, 2 to 4 sentences and alt text", () => {
    for (const screen of WELCOME_SCREENS) {
      expect(screen.headline.trim()).not.toBe("");
      expect(screen.alt.trim()).not.toBe("");
      const sentences = screen.text.split(/[.!?](?:\s+|$)/).filter((part) => part.trim() !== "");
      expect(sentences.length, screen.step).toBeGreaterThanOrEqual(2);
      expect(sentences.length, screen.step).toBeLessThanOrEqual(4);
    }
  });

  it("uses a different bundled file for each still", () => {
    const names = WELCOME_SCREENS.map((screen) => basename(screen.still.split("?")[0]!));
    expect(new Set(names).size).toBe(WELCOME_STEPS.length);
    for (const name of names) expect(assetNames).toContain(name);
  });
});

describe("welcomeImageSources", () => {
  const still = WELCOME_SCREENS[0]!;
  const animated = { ...still, animated: "welcome-1-animated.webp" };

  it("shows the still when the screen has no animated image", () => {
    expect(welcomeImageSources(still, false)).toEqual([still.still]);
    expect(welcomeImageSources(still, true)).toEqual([still.still]);
  });

  it("prefers the animated image, with the still behind it", () => {
    expect(welcomeImageSources(animated, false)).toEqual(["welcome-1-animated.webp", still.still]);
  });

  it("shows only the still under reduced motion", () => {
    expect(welcomeImageSources(animated, true)).toEqual([still.still]);
  });
});

function press(key: string, target: WelcomeKeyTarget, mods: Partial<WelcomeKeyInput> = {}) {
  return welcomeKeyAction(
    { key, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...mods },
    target,
  );
}

describe("welcomeKeyAction", () => {
  it("moves between the screens with the arrows", () => {
    expect(press("ArrowLeft", "other")).toBe("previous");
    expect(press("ArrowRight", "other")).toBe("next");
    expect(press("ArrowRight", "control")).toBe("next");
  });

  it("goes back with Alt+Left and ignores other Alt keys", () => {
    expect(press("ArrowLeft", "other", { altKey: true })).toBe("previous");
    expect(press("ArrowRight", "other", { altKey: true })).toBeNull();
  });

  it("activates the primary button with Enter, except on a button, link or field", () => {
    expect(press("Enter", "other")).toBe("primary");
    expect(press("Enter", "control")).toBeNull();
    expect(press("Enter", "field")).toBeNull();
  });

  it("does nothing in a text field", () => {
    expect(press("ArrowLeft", "field")).toBeNull();
    expect(press("ArrowRight", "field")).toBeNull();
    expect(press("ArrowLeft", "field", { altKey: true })).toBeNull();
  });

  it("leaves shortcuts with Ctrl, Meta or Shift alone", () => {
    expect(press("ArrowLeft", "other", { ctrlKey: true })).toBeNull();
    expect(press("ArrowRight", "other", { metaKey: true })).toBeNull();
    expect(press("Enter", "other", { shiftKey: true })).toBeNull();
    expect(press("a", "other")).toBeNull();
  });
});
