import { describe, expect, it } from "vitest";
import { fileMenuGroups, type FileMenuInput } from "./file-menu-items.js";

const base: FileMenuInput = {
  background: false,
  isDirectory: false,
  selectionCount: 1,
  clipboardFilled: false,
  fileCopy: true,
  molviewerEnabled: false,
  isMolecule: false,
};
const flat = (over: Partial<FileMenuInput>) => fileMenuGroups({ ...base, ...over }).flat();

describe("fileMenuGroups", () => {
  it("single file: today's items plus Cut and Copy, no Paste", () => {
    expect(flat({})).toEqual([
      "open",
      "cut",
      "copy",
      "copyAbsolutePath",
      "copyRelativePath",
      "download",
      "rename",
      "delete",
    ]);
  });

  it("single folder offers Paste only with a filled clipboard", () => {
    expect(flat({ isDirectory: true })).not.toContain("paste");
    expect(flat({ isDirectory: true, clipboardFilled: true })).toContain("paste");
    expect(flat({ clipboardFilled: true })).not.toContain("paste");
  });

  it("hides Copy without fileCopy", () => {
    expect(flat({ fileCopy: false })).not.toContain("copy");
    expect(flat({ fileCopy: false })).toContain("cut");
  });

  it("several rows: no Open, Download or Rename; Copy Paths and Delete", () => {
    expect(flat({ selectionCount: 3 })).toEqual(["cut", "copy", "copyPaths", "delete"]);
  });

  it("several rows on a folder add Paste when the clipboard is filled", () => {
    expect(flat({ selectionCount: 2, isDirectory: true, clipboardFilled: true })).toEqual([
      "cut",
      "copy",
      "paste",
      "copyPaths",
      "delete",
    ]);
  });

  it("background menu gains Paste only with a filled clipboard", () => {
    expect(flat({ background: true, isDirectory: true })).toEqual([
      "newFile",
      "newFolder",
      "copyDirPath",
      "copyDirRelativePath",
    ]);
    expect(flat({ background: true, isDirectory: true, clipboardFilled: true })).toContain("paste");
  });

  it("molecule files add the MolViewer items when enabled", () => {
    expect(flat({ molviewerEnabled: true, isMolecule: true }).slice(0, 3)).toEqual([
      "open",
      "openMolviewer",
      "openAsText",
    ]);
  });
});
