import { beforeEach, describe, expect, it } from "vitest";
import { openFileTab } from "./open-file-tab.js";
import { useTabStore } from "../../stores/tab-store.js";
import { useViewerSettingsStore } from "../../viewer-plugins/viewer-settings-store.js";

const CWD = "/work";

beforeEach(() => {
  useTabStore.setState({ tabs: [], activeTabId: null, activeWorkspaceCwd: null });
  useViewerSettingsStore.getState().reset();
});

const openedKinds = () => useTabStore.getState().tabs.map((t) => t.kind);

describe("openFileTab", () => {
  it("opens a molecule file as a text file tab when no viewer row exists", () => {
    openFileTab("/work/protein.pdb", CWD);
    expect(openedKinds()).toEqual(["file"]);
  });

  it("opens a molecule file as a molecule tab once the viewer is enabled", () => {
    useViewerSettingsStore.setState({ viewers: { molviewer: { enabled: true } } });
    openFileTab("/work/protein.pdb", CWD);
    expect(openedKinds()).toEqual(["molecule"]);
  });

  it("opens a non-molecule file as a file tab either way", () => {
    openFileTab("/work/a.ts", CWD);
    expect(openedKinds()).toEqual(["file"]);
  });
});
