import { describe, expect, it } from "vitest";
import { type PackState } from "../extensions/extensions-presentation.js";
import { packLine, packToast } from "./pack-install.js";

const STATES: Record<string, PackState> = {
  installing: { kind: "installing" },
  installed: { kind: "installed" },
  autoOff: { kind: "not_installed_auto_off" },
  failed: { kind: "failed", reason: "network" },
  off: { kind: "off" },
};

describe("packLine", () => {
  it("words each state as the spec's summary does", () => {
    expect(packLine(STATES.installing!)).toEqual({
      text: "Installing the science tools…",
      tone: "muted",
      retry: false,
    });
    expect(packLine(STATES.installed!)).toEqual({
      text: "Installed",
      tone: "success",
      retry: false,
    });
    expect(packLine(STATES.autoOff!)).toEqual({
      text: "Not installed: automatic installs are off on this daemon",
      tone: "warning",
      retry: false,
    });
    expect(packLine(STATES.failed!)).toEqual({
      text: "Could not install: network",
      tone: "danger",
      retry: true,
    });
  });

  it("offers Retry after a failure only", () => {
    const retry = Object.entries(STATES)
      .filter(([, state]) => packLine(state).retry)
      .map(([name]) => name);
    expect(retry).toEqual(["failed"]);
  });
});

describe("packToast", () => {
  it("says installed or could not install, and nothing else", () => {
    expect(packToast(STATES.installed!)).toEqual({
      text: "Installed the science tools.",
      variant: "success",
    });
    expect(packToast(STATES.failed!)).toEqual({
      text: "Could not install the science tools: network",
      variant: "error",
    });
    expect(packToast(STATES.installing!)).toBeNull();
    expect(packToast(STATES.autoOff!)).toBeNull();
    expect(packToast(STATES.off!)).toBeNull();
  });
});
