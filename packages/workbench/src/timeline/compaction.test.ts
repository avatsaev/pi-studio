import { describe, expect, it } from "vitest";
import { compactionLabel, isCompactionPending } from "./compaction.js";
import type { CompactionRow } from "./row-model.js";

function row(over: Partial<CompactionRow>): CompactionRow {
  return { kind: "compaction", id: "r1", compactionId: "c1", phase: "started", ...over };
}

describe("compactionLabel", () => {
  it("started, with and without a reason", () => {
    expect(compactionLabel(row({ reason: "manual" }))).toBe("Compacting context… (manual)");
    expect(compactionLabel(row({}))).toBe("Compacting context…");
  });

  it("completed shows before → ~after, or just before when the estimate is absent", () => {
    const base = { phase: "completed" as const, tokensBefore: 168_000 };
    expect(compactionLabel(row({ ...base, estimatedTokensAfter: 14_000 }))).toBe(
      "Context compacted · 168k → ~14k",
    );
    expect(compactionLabel(row({ ...base }))).toBe("Context compacted · 168k before");
    expect(compactionLabel(row({ phase: "completed" }))).toBe("Context compacted");
  });

  it("keeps one decimal below 100k-style round numbers and trims a trailing zero", () => {
    const r = row({ phase: "completed", tokensBefore: 14_500, estimatedTokensAfter: 900 });
    expect(compactionLabel(r)).toBe("Context compacted · 14.5k → ~900");
  });

  it("labels automatic reasons, and a retrying overflow", () => {
    expect(compactionLabel(row({ reason: "threshold" }))).toBe(
      "Compacting context… (auto · threshold)",
    );
    expect(compactionLabel(row({ reason: "overflow", willRetry: true }))).toBe(
      "Compacting context… (auto · overflow · retrying turn)",
    );
  });

  it("failed and canceled", () => {
    expect(compactionLabel(row({ phase: "failed", error: "boom" }))).toBe(
      "Compaction failed: boom",
    );
    expect(compactionLabel(row({ phase: "failed" }))).toBe("Compaction failed");
    expect(compactionLabel(row({ phase: "canceled" }))).toBe("Compaction canceled");
  });
});

describe("compactionLabel — shake", () => {
  const shake = (over: Partial<CompactionRow>): CompactionRow =>
    row({ method: "shake", phase: "completed", ...over });

  it("completed reads before → ~after and the region count", () => {
    expect(
      compactionLabel(shake({ tokensBefore: 84_000, estimatedTokensAfter: 31_000, regions: 12 })),
    ).toBe("Context shaken · 84k → ~31k · 12 regions");
    expect(
      compactionLabel(shake({ tokensBefore: 84_000, estimatedTokensAfter: 31_000, regions: 1 })),
    ).toBe("Context shaken · 84k → ~31k · 1 region");
  });

  it("marks an automatic shake, and omits what the row does not carry", () => {
    expect(
      compactionLabel(
        shake({
          reason: "threshold",
          tokensBefore: 92_000,
          estimatedTokensAfter: 64_000,
          regions: 9,
        }),
      ),
    ).toBe("Context shaken · 92k → ~64k · 9 regions (auto)");
    expect(compactionLabel(shake({}))).toBe("Context shaken");
    expect(compactionLabel(shake({ tokensBefore: 84_000, regions: 3 }))).toBe(
      "Context shaken · 84k before · 3 regions",
    );
  });

  it("started, failed and canceled name the shake, not a compaction", () => {
    expect(compactionLabel(shake({ phase: "started" }))).toBe("Shaking context…");
    expect(compactionLabel(shake({ phase: "started", reason: "threshold" }))).toBe(
      "Shaking context… (auto)",
    );
    expect(compactionLabel(shake({ phase: "failed", error: "busy" }))).toBe("Shake failed: busy");
    expect(compactionLabel(shake({ phase: "canceled" }))).toBe("Shake canceled");
  });

  it("a summary row without reason or summary renders cleanly, and method summary is a compaction", () => {
    expect(compactionLabel(row({ phase: "completed", tokensBefore: 10_000 }))).toBe(
      "Context compacted · 10k before",
    );
    expect(compactionLabel(row({ method: "summary", phase: "completed" }))).toBe(
      "Context compacted",
    );
  });
});

describe("isCompactionPending", () => {
  it("is true exactly while a started row exists", () => {
    expect(isCompactionPending([])).toBe(false);
    expect(isCompactionPending([row({})])).toBe(true);
    expect(isCompactionPending([row({ phase: "completed" }), row({ phase: "failed" })])).toBe(
      false,
    );
    expect(isCompactionPending([row({ phase: "completed" }), row({ compactionId: "c2" })])).toBe(
      true,
    );
  });
});
