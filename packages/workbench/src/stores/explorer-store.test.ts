import { beforeEach, describe, expect, it } from "vitest";
import { useExplorerStore } from "./explorer-store.js";

beforeEach(() => {
  useExplorerStore.setState({
    rootPath: "",
    expanded: new Set(),
    expandedByRoot: new Map(),
    draft: null,
    renaming: null,
    selection: new Set(),
    anchor: null,
    focus: null,
    clipboard: null,
  });
});

describe("explorer store — tree expansion", () => {
  it("setRoot seeds rootPath and auto-expands it", () => {
    useExplorerStore.getState().setRoot("/home/dev/project");
    const s = useExplorerStore.getState();
    expect(s.rootPath).toBe("/home/dev/project");
    expect(s.expanded.has("/home/dev/project")).toBe(true);
  });

  it("toggle expands then collapses a directory", () => {
    useExplorerStore.getState().setRoot("/home/dev/project");
    useExplorerStore.getState().toggle("/home/dev/project/src");
    expect(useExplorerStore.getState().expanded.has("/home/dev/project/src")).toBe(true);
    useExplorerStore.getState().toggle("/home/dev/project/src");
    expect(useExplorerStore.getState().expanded.has("/home/dev/project/src")).toBe(false);
  });

  it("toggle collapses and re-expands the root row itself", () => {
    useExplorerStore.getState().setRoot("/home/dev/project");
    useExplorerStore.getState().toggle("/home/dev/project");
    expect(useExplorerStore.getState().expanded.has("/home/dev/project")).toBe(false);
    useExplorerStore.getState().toggle("/home/dev/project");
    expect(useExplorerStore.getState().expanded.has("/home/dev/project")).toBe(true);
  });

  it("a collapsed root survives a switch to another workspace and back", () => {
    useExplorerStore.getState().setRoot("/home/dev/project-a");
    useExplorerStore.getState().toggle("/home/dev/project-a");
    useExplorerStore.getState().setRoot("/home/dev/project-b");
    useExplorerStore.getState().setRoot("/home/dev/project-a");
    expect(useExplorerStore.getState().expanded.has("/home/dev/project-a")).toBe(false);
  });

  it("remembers a workspace's expanded set across a switch to another workspace and back", () => {
    const store = useExplorerStore.getState();
    store.setRoot("/home/dev/project-a");
    store.toggle("/home/dev/project-a/src");
    store.toggle("/home/dev/project-a/src/features");

    store.setRoot("/home/dev/project-b");
    expect(useExplorerStore.getState().expanded).toEqual(new Set(["/home/dev/project-b"]));

    useExplorerStore.getState().setRoot("/home/dev/project-a");
    const restored = useExplorerStore.getState().expanded;
    expect(restored.has("/home/dev/project-a")).toBe(true);
    expect(restored.has("/home/dev/project-a/src")).toBe(true);
    expect(restored.has("/home/dev/project-a/src/features")).toBe(true);
  });

  it("a fresh setRoot on a never-visited root starts with only the root expanded", () => {
    useExplorerStore.getState().setRoot("/home/dev/project-a");
    useExplorerStore.getState().toggle("/home/dev/project-a/src");
    useExplorerStore.getState().setRoot("/home/dev/project-c");
    expect(useExplorerStore.getState().expanded).toEqual(new Set(["/home/dev/project-c"]));
  });
});

describe("explorer store — draft", () => {
  it("startDraft sets draft and expands the target directory", () => {
    useExplorerStore.getState().setRoot("/home/dev/project");
    useExplorerStore.getState().startDraft("/home/dev/project/src", "directory");
    const s = useExplorerStore.getState();
    expect(s.draft).toEqual({ parentPath: "/home/dev/project/src", kind: "directory" });
    expect(s.expanded.has("/home/dev/project/src")).toBe(true);
  });

  it("cancelDraft clears the draft", () => {
    useExplorerStore.getState().setRoot("/home/dev/project");
    useExplorerStore.getState().startDraft("/home/dev/project/src", "file");
    useExplorerStore.getState().cancelDraft();
    expect(useExplorerStore.getState().draft).toBeNull();
  });

  it("setRoot clears any in-progress draft", () => {
    useExplorerStore.getState().setRoot("/home/dev/project-a");
    useExplorerStore.getState().startDraft("/home/dev/project-a/src", "file");
    useExplorerStore.getState().setRoot("/home/dev/project-b");
    expect(useExplorerStore.getState().draft).toBeNull();
  });
});

const one = (path: string) => ({ selection: new Set([path]), anchor: path, focus: path });

describe("explorer store — selection", () => {
  it("applySelection records selection, anchor and focus together", () => {
    useExplorerStore.getState().applySelection({
      selection: new Set(["/p/a", "/p/b"]),
      anchor: "/p/a",
      focus: "/p/b",
    });
    const s = useExplorerStore.getState();
    expect(s.selection).toEqual(new Set(["/p/a", "/p/b"]));
    expect(s.anchor).toBe("/p/a");
    expect(s.focus).toBe("/p/b");
  });

  it("setRoot clears selection, anchor and focus but keeps the clipboard", () => {
    useExplorerStore.getState().setRoot("/home/dev/project-a");
    useExplorerStore.getState().applySelection(one("/home/dev/project-a/src"));
    useExplorerStore.getState().setClipboard({ mode: "cut", paths: ["/home/dev/project-a/src"] });
    useExplorerStore.getState().setRoot("/home/dev/project-b");
    const s = useExplorerStore.getState();
    expect(s.selection.size).toBe(0);
    expect(s.anchor).toBeNull();
    expect(s.focus).toBeNull();
    expect(s.clipboard).toEqual({ mode: "cut", paths: ["/home/dev/project-a/src"] });
  });

  it("expand adds a collapsed path once and keeps expandedByRoot in sync", () => {
    useExplorerStore.getState().setRoot("/proj");
    useExplorerStore.getState().expand("/proj/a");
    const s = useExplorerStore.getState();
    expect(s.expanded).toEqual(new Set(["/proj", "/proj/a"]));
    expect(s.expandedByRoot.get("/proj")).toEqual(s.expanded);
    useExplorerStore.getState().expand("/proj/a");
    expect(useExplorerStore.getState().expanded).toBe(s.expanded);
  });
});

describe("explorer store — forgetDeleted", () => {
  it("drops deleted paths from expanded, selection and clipboard and refocuses the parent", () => {
    useExplorerStore.setState({
      rootPath: "/proj",
      expanded: new Set(["/proj", "/proj/a", "/proj/a/b", "/proj/keep"]),
      expandedByRoot: new Map(),
      selection: new Set(["/proj/a", "/proj/a/b/f", "/proj/keep/x", "/proj/z"]),
      anchor: "/proj/a",
      focus: "/proj/a/b",
      clipboard: { mode: "cut", paths: ["/proj/a/b/f", "/proj/z"] },
    });
    useExplorerStore.getState().forgetDeleted(["/proj/a", "/proj/z"], "/proj");
    const s = useExplorerStore.getState();
    expect(s.expanded).toEqual(new Set(["/proj", "/proj/keep"]));
    expect(s.expandedByRoot.get("/proj")).toEqual(s.expanded);
    expect(s.selection).toEqual(new Set(["/proj/keep/x"]));
    expect(s.anchor).toBeNull();
    expect(s.focus).toBe("/proj");
    expect(s.clipboard).toBeNull();
  });

  it("keeps a clipboard path that survives", () => {
    useExplorerStore.setState({
      rootPath: "/proj",
      expanded: new Set(["/proj"]),
      clipboard: { mode: "copy", paths: ["/proj/a", "/proj/b"] },
    });
    useExplorerStore.getState().forgetDeleted(["/proj/a"], "/proj");
    expect(useExplorerStore.getState().clipboard).toEqual({ mode: "copy", paths: ["/proj/b"] });
  });
});

describe("explorer store — repathAfterMove", () => {
  it("carries a moved expanded directory and its expanded descendants to the new prefix", () => {
    useExplorerStore.setState({
      rootPath: "/proj",
      expanded: new Set(["/proj", "/proj/a", "/proj/a/b", "/proj/a/b/c"]),
      expandedByRoot: new Map(),
      draft: null,
    });
    useExplorerStore.getState().repathAfterMove("/proj/a", "/proj/x/a", "/proj/x");
    const { expanded } = useExplorerStore.getState();
    expect(expanded).toEqual(
      new Set(["/proj", "/proj/x", "/proj/x/a", "/proj/x/a/b", "/proj/x/a/b/c"]),
    );
  });

  it("leaves an expanded path unrelated to the move byte-identical", () => {
    useExplorerStore.setState({
      rootPath: "/proj",
      expanded: new Set(["/proj", "/proj/notes", "/proj/notes-old"]),
      expandedByRoot: new Map(),
      draft: null,
    });
    useExplorerStore.getState().repathAfterMove("/proj/notes", "/proj/x/notes", "/proj/x");
    const { expanded } = useExplorerStore.getState();
    expect(expanded.has("/proj/notes-old")).toBe(true);
  });

  it("rewrites selection, anchor and focus under the moved item and leaves the clipboard alone", () => {
    useExplorerStore.setState({
      rootPath: "/proj",
      expanded: new Set(["/proj"]),
      expandedByRoot: new Map(),
      draft: null,
      selection: new Set(["/proj/a/file.ts", "/proj/other"]),
      anchor: "/proj/a/file.ts",
      focus: "/proj/a",
      clipboard: { mode: "cut", paths: ["/proj/a/file.ts"] },
    });
    useExplorerStore.getState().repathAfterMove("/proj/a", "/proj/x/a", "/proj/x");
    const s = useExplorerStore.getState();
    expect(s.selection).toEqual(new Set(["/proj/x/a/file.ts", "/proj/other"]));
    expect(s.anchor).toBe("/proj/x/a/file.ts");
    expect(s.focus).toBe("/proj/x/a");
    expect(s.clipboard).toEqual({ mode: "cut", paths: ["/proj/a/file.ts"] });
  });

  it("leaves an empty selection and null anchor/focus alone", () => {
    useExplorerStore.setState({
      rootPath: "/proj",
      expanded: new Set(["/proj"]),
      expandedByRoot: new Map(),
      draft: null,
    });
    useExplorerStore.getState().repathAfterMove("/proj/a", "/proj/x/a", "/proj/x");
    const s = useExplorerStore.getState();
    expect(s.selection.size).toBe(0);
    expect(s.anchor).toBeNull();
    expect(s.focus).toBeNull();
  });

  it("expands toParent even if it was collapsed before", () => {
    useExplorerStore.setState({
      rootPath: "/proj",
      expanded: new Set(["/proj"]),
      expandedByRoot: new Map(),
      draft: null,
    });
    useExplorerStore.getState().repathAfterMove("/proj/a", "/proj/x/a", "/proj/x");
    expect(useExplorerStore.getState().expanded.has("/proj/x")).toBe(true);
  });

  it("keeps expandedByRoot for the current rootPath in sync with the new expanded set", () => {
    useExplorerStore.setState({
      rootPath: "/proj",
      expanded: new Set(["/proj", "/proj/a"]),
      expandedByRoot: new Map(),
      draft: null,
    });
    useExplorerStore.getState().repathAfterMove("/proj/a", "/proj/x/a", "/proj/x");
    const s = useExplorerStore.getState();
    expect(s.expandedByRoot.get(s.rootPath)).toEqual(s.expanded);
  });

  it("leaves draft unchanged", () => {
    const draft = { parentPath: "/proj/a", kind: "file" as const };
    useExplorerStore.setState({
      rootPath: "/proj",
      expanded: new Set(["/proj"]),
      expandedByRoot: new Map(),
      draft,
    });
    useExplorerStore.getState().repathAfterMove("/proj/a", "/proj/x/a", "/proj/x");
    expect(useExplorerStore.getState().draft).toBe(draft);
  });
});

describe("explorer store — rename", () => {
  it("startRename sets renaming and nulls any in-progress draft", () => {
    useExplorerStore.getState().setRoot("/home/dev/project");
    useExplorerStore.getState().startDraft("/home/dev/project/src", "file");
    useExplorerStore.getState().startRename("/home/dev/project/a.ts");
    const s = useExplorerStore.getState();
    expect(s.renaming).toBe("/home/dev/project/a.ts");
    expect(s.draft).toBeNull();
  });

  it("startDraft nulls renaming and sets the draft", () => {
    useExplorerStore.getState().setRoot("/home/dev/project");
    useExplorerStore.getState().startRename("/home/dev/project/a.ts");
    useExplorerStore.getState().startDraft("/home/dev/project/src", "directory");
    const s = useExplorerStore.getState();
    expect(s.renaming).toBeNull();
    expect(s.draft).toEqual({ parentPath: "/home/dev/project/src", kind: "directory" });
  });

  it("setRoot nulls both renaming and draft", () => {
    useExplorerStore.getState().setRoot("/home/dev/project-a");
    useExplorerStore.getState().startRename("/home/dev/project-a/a.ts");
    useExplorerStore.getState().setRoot("/home/dev/project-b");
    const s = useExplorerStore.getState();
    expect(s.renaming).toBeNull();
    expect(s.draft).toBeNull();
  });

  it("cancelRename nulls renaming and leaves draft, expanded, and selected untouched", () => {
    useExplorerStore.getState().setRoot("/home/dev/project");
    useExplorerStore.getState().applySelection(one("/home/dev/project/a.ts"));
    useExplorerStore.getState().startRename("/home/dev/project/a.ts");
    const before = useExplorerStore.getState();
    useExplorerStore.getState().cancelRename();
    const after = useExplorerStore.getState();
    expect(after.renaming).toBeNull();
    expect(after.draft).toBe(before.draft);
    expect(after.expanded).toBe(before.expanded);
    expect(after.selection).toEqual(new Set(["/home/dev/project/a.ts"]));
  });

  it("repathAfterMove nulls renaming while its existing rewrite behavior stays byte-identical", () => {
    useExplorerStore.setState({
      rootPath: "/proj",
      expanded: new Set(["/proj", "/proj/a", "/proj/a/b"]),
      expandedByRoot: new Map(),
      draft: null,
      selection: new Set(["/proj/a"]),
      renaming: "/proj/a",
    });
    useExplorerStore.getState().repathAfterMove("/proj/a", "/proj/x/a", "/proj/x");
    const s = useExplorerStore.getState();
    expect(s.renaming).toBeNull();
    expect(s.expanded).toEqual(new Set(["/proj", "/proj/x", "/proj/x/a", "/proj/x/a/b"]));
    expect(s.selection).toEqual(new Set(["/proj/x/a"]));
  });

  it("never holds both renaming and draft through an interleaved start sequence", () => {
    useExplorerStore.getState().setRoot("/proj");
    useExplorerStore.getState().startRename("/proj/a.ts");
    expect(useExplorerStore.getState().draft).toBeNull();
    useExplorerStore.getState().startDraft("/proj", "file");
    expect(useExplorerStore.getState().renaming).toBeNull();
    useExplorerStore.getState().startRename("/proj/b.ts");
    expect(useExplorerStore.getState().draft).toBeNull();
    useExplorerStore.getState().cancelRename();
    expect(useExplorerStore.getState().draft).toBeNull();
  });
});
