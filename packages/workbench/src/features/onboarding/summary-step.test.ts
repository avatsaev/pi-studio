import { describe, expect, it } from "vitest";
import type { ExtensionPacksListResponse, ExtensionPacksSetResponse } from "@av-pi-studio/protocol";
import {
  type PackRequestView,
  type SummaryInput,
  summaryPackLine,
  summaryView,
} from "./summary-step.js";

const NO_REQUEST: PackRequestView = { pack: null, inFlight: false, response: undefined };

function list(over: Partial<ExtensionPacksListResponse> = {}): ExtensionPacksListResponse {
  return {
    type: "extension_packs_list_response",
    requestId: "r1",
    autoSync: true,
    selected: ["science"],
    packs: [
      {
        id: "science",
        title: "Science",
        description: "",
        packages: [{ source: "npm:pi-molagent", status: "installed" }],
      },
    ],
    ...over,
  } as ExtensionPacksListResponse;
}

function input(over: Partial<SummaryInput> = {}): SummaryInput {
  return {
    entry: { name: "Lab server", kind: "ssh" },
    hostname: "lab",
    version: "0.1.0",
    minDaemonVersion: "0.1.0",
    providerAuth: true,
    providers: { status: "success", data: [] },
    persona: "coding",
    pack: NO_REQUEST,
    ...over,
  };
}

describe("summaryView: the daemon", () => {
  it("shows the daemon's name, kind and version", () => {
    expect(summaryView(input()).rows.slice(0, 3)).toEqual([
      { label: "Daemon", text: "Lab server", tone: null },
      { label: "Kind", text: "SSH host", tone: null },
      { label: "Version", text: "0.1.0", tone: null },
    ]);
  });

  it("falls back to the host name without a registry entry, and omits the kind", () => {
    const rows = summaryView(input({ entry: null, version: undefined })).rows;
    expect(rows[0]).toEqual({ label: "Daemon", text: "lab", tone: null });
    expect(rows.map((row) => row.label)).not.toContain("Kind");
    expect(rows[1]).toEqual({ label: "Version", text: "Not reported", tone: null });
  });
});

describe("summaryView: the outdated-daemon warning (C1)", () => {
  it("repeats the notice for a daemon below the app's minimum", () => {
    const view = summaryView(input({ version: "0.0.9", minDaemonVersion: "0.1.0" }));
    expect(view.warning).toContain("This daemon is 0.0.9");
  });

  it("has none at the minimum, or when the host sets none", () => {
    expect(summaryView(input()).warning).toBeNull();
    expect(
      summaryView(input({ version: "0.0.1", minDaemonVersion: undefined })).warning,
    ).toBeNull();
  });
});

describe("summaryView: the pack", () => {
  it("has no pack row for Coding", () => {
    const view = summaryView(input({ persona: "coding", pack: NO_REQUEST }));
    expect(view.rows.map((row) => row.label)).not.toContain("Science tools");
    expect(view.packRetry).toBe(false);
  });

  it("shows Installing until the request has answered", () => {
    expect(summaryPackLine(NO_REQUEST).text).toBe("Installing the science tools…");
    expect(summaryPackLine({ pack: "science", inFlight: true, response: undefined }).text).toBe(
      "Installing the science tools…",
    );
  });

  it("shows Installed for an answer with every entry installed", () => {
    const view = summaryView(
      input({ persona: "scientist", pack: { pack: "science", inFlight: false, response: list() } }),
    );
    expect(view.rows.at(-1)).toEqual({
      label: "Science tools",
      text: "Installed",
      tone: "success",
    });
    expect(view.packRetry).toBe(false);
  });

  it("shows the failure and offers Retry: an unknown pack, a report failure, a transport error", () => {
    const unknown: ExtensionPacksSetResponse = {
      type: "extension_packs_set_response",
      requestId: "r2",
      ok: false,
      error: "unknown pack: science",
      autoSync: true,
      selected: [],
      packs: [],
    };
    for (const response of [unknown, new Error("timed out")]) {
      const view = summaryView(
        input({ persona: "scientist", pack: { pack: "science", inFlight: false, response } }),
      );
      expect(view.rows.at(-1)?.tone).toBe("danger");
      expect(view.rows.at(-1)?.text).toMatch(/^Could not install: /);
      expect(view.packRetry).toBe(true);
    }
  });

  it("says automatic installs are off when entries stay pending", () => {
    const response = list({
      autoSync: false,
      packs: [
        {
          id: "science",
          title: "Science",
          description: "",
          packages: [{ source: "npm:pi-molagent", status: "pending" }],
        },
      ],
    } as Partial<ExtensionPacksListResponse>);
    expect(summaryPackLine({ pack: "science", inFlight: false, response }).tone).toBe("warning");
  });
});

describe("summaryView: the provider", () => {
  it("carries the provider line", () => {
    const view = summaryView(
      input({
        providers: {
          status: "success",
          data: [{ id: "a", name: "Anthropic", authTypes: ["oauth"], configured: true }],
        },
      }),
    );
    expect(view.rows.find((row) => row.label === "Model provider")).toEqual({
      label: "Model provider",
      text: "Connected: Anthropic",
      tone: "success",
    });
  });
});
