import { describe, expect, it } from "vitest";
import { addOptions, favouriteRows, stepIndex } from "./models-panel-view.js";

const catalogue = [
  { id: "sonnet", label: "Claude Sonnet", provider: "anthropic" },
  { id: "gpt", provider: "openai" },
  { id: "sonnet", label: "Sonnet via proxy", provider: "proxy" },
  { id: "gpt", provider: "openai" },
];

describe("favouriteRows", () => {
  it("keeps stored order, labels from the catalogue and marks unlisted models unavailable", () => {
    const rows = favouriteRows(
      [
        { provider: "proxy", modelId: "sonnet" },
        { provider: "anthropic", modelId: "gone" },
        { provider: "openai", modelId: "gpt" },
      ],
      catalogue,
    );
    expect(rows.map((r) => [r.key, r.label, r.available])).toEqual([
      ["proxy/sonnet", "Sonnet via proxy", true],
      ["anthropic/gone", "gone", false],
      ["openai/gpt", "gpt", true],
    ]);
  });

  it("treats the same id under another provider as a different model", () => {
    const [row] = favouriteRows([{ provider: "openai", modelId: "sonnet" }], catalogue);
    expect(row!.available).toBe(false);
  });

  it("counts every row available when there is no catalogue", () => {
    const rows = favouriteRows([{ provider: "anthropic", modelId: "gone" }], undefined);
    expect(rows[0]!.available).toBe(true);
  });

  it("marks everything unavailable against a known, empty catalogue", () => {
    const rows = favouriteRows([{ provider: "anthropic", modelId: "sonnet" }], []);
    expect(rows[0]!.available).toBe(false);
  });
});

describe("addOptions", () => {
  it("offers catalogue models that are not favourites yet, once each, carrying provider as group", () => {
    const options = addOptions(catalogue, [{ provider: "anthropic", modelId: "sonnet" }]);
    expect(options.map((o) => [o.group, o.value, o.label, o.description])).toEqual([
      ["openai", "gpt", "gpt", "openai/gpt"],
      ["proxy", "sonnet", "Sonnet via proxy", "proxy/sonnet"],
    ]);
  });
});

describe("stepIndex", () => {
  it("steps within the list and refuses to leave it", () => {
    expect(stepIndex(1, -1, 3)).toBe(0);
    expect(stepIndex(1, 1, 3)).toBe(2);
    expect(stepIndex(0, -1, 3)).toBeNull();
    expect(stepIndex(2, 1, 3)).toBeNull();
  });
});
