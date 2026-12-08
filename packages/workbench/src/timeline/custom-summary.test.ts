import { describe, expect, it } from "vitest";

import { classifyValue, humanizeLabel, statusTone, summarizeFields } from "./custom-summary";
import type { ValueKind } from "./custom-summary";

describe("classifyValue", () => {
  it.each<[string, unknown, ValueKind]>([
    ["two words", "Probe run finished", "sentence"],
    ["a sentence with edge whitespace", "  hello world  ", "sentence"],
    ["a tab between words", "a\tb", "sentence"],
    ["a path with spaces is a sentence", "/tmp/my dir/file.log", "sentence"],
    ["an absolute path", "/tmp/probe/j1.log", "path"],
    ["a home path", "~/notes/today.md", "path"],
    ["a Windows drive path", "C:\\Users\\me\\out.txt", "path"],
    ["the root path", "/", "path"],
    ["a one-word status", "completed", "word"],
    ["a word with underscore", "in_progress", "word"],
    ["a word with dash", "in-progress", "word"],
    ["a 24-character word", "a".repeat(24), "word"],
    ["a true boolean", true, "word"],
    ["a false boolean", false, "word"],
    ["an id", "j1a2b3", "id"],
    ["a long mixed id", "task_9f3a1c7e-22", "id"],
    ["a path wins over an id", "/a1b2c3d4", "path"],
    ["a word wins over an id", "abcdefgh", "word"],
    ["a 25-character word is not a word", "a".repeat(25), "other"],
    ["a 5-character mixed string is not an id", "a1b2c", "other"],
    ["6 digits only is not an id", "123456", "other"],
    ["6 letters and punctuation is not an id", "ab.cd.", "other"],
    ["a tilde without slash is not a path", "~abc", "other"],
    ["a relative path is not a path", "src/index.ts", "other"],
    ["an empty string", "", "other"],
    ["whitespace only", "   ", "other"],
    ["a number", 42, "other"],
    ["null", null, "other"],
    ["undefined", undefined, "other"],
    ["an object", { a: 1 }, "other"],
    ["an array", ["a", "b"], "other"],
  ])("%s", (_name, value, kind) => {
    expect(classifyValue(value)).toBe(kind);
  });
});

describe("statusTone", () => {
  it.each(["ok", "done", "complete", "completed", "success", "succeeded", "passed", "finished"])(
    "%s is success",
    (word) => {
      expect(statusTone(word)).toBe("success");
    },
  );

  it.each(["failed", "failure", "error", "errored", "crashed", "aborted", "timeout"])(
    "%s is error",
    (word) => {
      expect(statusTone(word)).toBe("error");
    },
  );

  it.each([
    "running",
    "pending",
    "queued",
    "waiting",
    "started",
    "retrying",
    "in_progress",
    "in-progress",
  ])("%s is warning", (word) => {
    expect(statusTone(word)).toBe("warning");
  });

  it("ignores case", () => {
    expect(statusTone("COMPLETED")).toBe("success");
    expect(statusTone("Failed")).toBe("error");
    expect(statusTone("In_Progress")).toBe("warning");
  });

  it.each(["skipped", "true", "false", "cancelled", "", "constructor", "toString", "__proto__"])(
    "%j is muted",
    (word) => {
      expect(statusTone(word)).toBe("muted");
    },
  );
});

describe("humanizeLabel", () => {
  it.each([
    ["output_file", "Output file"],
    ["outputFile", "Output file"],
    ["output-file", "Output file"],
    ["output.file", "Output file"],
    ["ns:output file", "Ns output file"],
    ["OUTPUT_FILE", "Output file"],
    ["state", "State"],
    ["log__file", "Log file"],
    ["_leading", "Leading"],
    ["trailing_", "Trailing"],
  ])("%s → %s", (name, label) => {
    expect(humanizeLabel(name)).toBe(label);
  });

  it.each([
    ["job_id", "Job ID"],
    ["jobId", "Job ID"],
    ["task_ID", "Task ID"],
    ["bg-monitor-event", "BG monitor event"],
    ["id", "ID"],
    ["log_url", "Log URL"],
    ["request_uri", "Request URI"],
    ["api_key", "API key"],
    ["ui", "UI"],
    ["pid", "PID"],
    ["cpu_gpu", "CPU GPU"],
    ["jsonBody", "JSON body"],
    ["xml_sha", "XML SHA"],
  ])("upper-cases acronyms: %s → %s", (name, label) => {
    expect(humanizeLabel(name)).toBe(label);
  });

  it("does not upper-case a word that merely contains an acronym", () => {
    expect(humanizeLabel("identity_guide")).toBe("Identity guide");
  });

  it("shows a name without any word verbatim", () => {
    expect(humanizeLabel("")).toBe("");
    expect(humanizeLabel("___")).toBe("___");
    expect(humanizeLabel("-.:")).toBe("-.:");
    expect(humanizeLabel("  ")).toBe("  ");
  });

  it("capitalises a leading non-ASCII letter", () => {
    expect(humanizeLabel("état_final")).toBe("État final");
  });
});

describe("summarizeFields", () => {
  const probe = {
    job_id: "j1a2b3",
    state: "completed",
    log_file: "/tmp/probe/j1.log",
    summary: "Probe run finished & cleaned up",
  };

  it("builds title, chips and ordered properties", () => {
    expect(summarizeFields(probe)).toEqual({
      title: { name: "summary", text: "Probe run finished & cleaned up" },
      chips: [{ name: "state", text: "completed", tone: "success" }],
      properties: [
        { name: "state", label: "State", kind: "chip", value: "completed" },
        { name: "log_file", label: "Log file", kind: "path", value: "/tmp/probe/j1.log" },
        { name: "job_id", label: "Job ID", kind: "id", value: "j1a2b3" },
      ],
    });
  });

  it("picks the first sentence as the title and keeps later sentences as properties", () => {
    const summary = summarizeFields({ a: "first one here", b: "second one here" });
    expect(summary.title).toEqual({ name: "a", text: "first one here" });
    expect(summary.properties).toEqual([
      { name: "b", label: "B", kind: "sentence", value: "second one here" },
    ]);
  });

  it("trims the title text", () => {
    expect(summarizeFields({ a: "  two words \n" }).title?.text).toBe("two words");
  });

  it("has no title when no field is a sentence", () => {
    const summary = summarizeFields({ state: "failed", n: 3 });
    expect(summary.title).toBeUndefined();
    expect(summary.chips).toEqual([{ name: "state", text: "failed", tone: "error" }]);
  });

  it("has no chips when no field is a word", () => {
    const summary = summarizeFields({ title: "Hello there", n: 3, p: "/x" });
    expect(summary.chips).toEqual([]);
  });

  it("makes every word and boolean a chip in document order, booleans muted", () => {
    const summary = summarizeFields({
      a: "running",
      ok: true,
      b: "skipped",
      c: false,
      d: "ok",
    });
    expect(summary.chips).toEqual([
      { name: "a", text: "running", tone: "warning" },
      { name: "ok", text: "true", tone: "muted" },
      { name: "b", text: "skipped", tone: "muted" },
      { name: "c", text: "false", tone: "muted" },
      { name: "d", text: "ok", tone: "success" },
    ]);
    expect(summary.properties.map((p) => p.kind)).toEqual(["chip", "chip", "chip", "chip", "chip"]);
    expect(summary.properties[1]?.value).toBe(true);
  });

  it("groups properties: chips, paths, sentences and others (document order), ids last", () => {
    const summary = summarizeFields({
      id1: "a1b2c3d4",
      count: 7,
      title: "The headline",
      note: "another sentence here",
      file: "/tmp/x",
      status: "done",
      nested: { k: 1 },
      id2: "z9y8x7w6",
      empty: "",
      dir: "~/y",
      flag: true,
    });
    expect(summary.properties.map((p) => [p.name, p.kind])).toEqual([
      ["status", "chip"],
      ["flag", "chip"],
      ["file", "path"],
      ["dir", "path"],
      ["count", "other"],
      ["note", "sentence"],
      ["nested", "other"],
      ["empty", "other"],
      ["id1", "id"],
      ["id2", "id"],
    ]);
  });

  it("uses humanised labels and keeps values as given", () => {
    const nested = { k: 1 };
    const summary = summarizeFields({ outputFile: "/a/b", bg_pid: 12, extra: nested });
    expect(summary.properties).toEqual([
      { name: "outputFile", label: "Output file", kind: "path", value: "/a/b" },
      { name: "bg_pid", label: "BG PID", kind: "other", value: 12 },
      { name: "extra", label: "Extra", kind: "other", value: nested },
    ]);
  });

  it("treats a repeated XML field (an array) as an other property", () => {
    const summary = summarizeFields({ line: ["a", "b"] });
    expect(summary.properties).toEqual([
      { name: "line", label: "Line", kind: "other", value: ["a", "b"] },
    ]);
  });

  it("summarises a null-prototype field set", () => {
    const fields: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
    Object.defineProperty(fields, "__proto__", { value: "ready", enumerable: true });
    expect(summarizeFields(fields).chips).toEqual([
      { name: "__proto__", text: "ready", tone: "muted" },
    ]);
  });

  it("returns empty lists for no fields", () => {
    expect(summarizeFields({})).toEqual({ chips: [], properties: [] });
  });
});
