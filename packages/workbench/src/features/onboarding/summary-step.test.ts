import { describe, expect, it } from "vitest";
import type { ExtensionPacksListResponse, ExtensionPacksSetResponse } from "@av-pi-studio/protocol";
import {
  type PackRequestView,
  type SummaryInput,
  scienceWait,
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
    science: null,
    prerequisites: [],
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
    expect(view.rows.find((row) => row.label === "Science tools")).toEqual({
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
      const packRow = view.rows.find((row) => row.label === "Science tools");
      expect(packRow?.tone).toBe("danger");
      expect(packRow?.text).toMatch(/^Could not install: /);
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

  it("shows Python for plots under the pack and offers Retry when it failed", () => {
    const pack = { pack: "science", inFlight: false, response: list() };
    const failed = summaryView(
      input({
        persona: "scientist",
        pack,
        prerequisites: [
          { id: "python", title: "Python", state: "failed", message: "no route", command: "uv" },
        ],
      }),
    );
    const labels = failed.rows.map((row) => row.label);
    expect(labels.indexOf("Python for plots")).toBe(labels.indexOf("Science tools") + 1);
    expect(failed.rows.find((row) => row.label === "Python for plots")).toEqual({
      label: "Python for plots",
      text: "not set up. no route",
      tone: "danger",
    });
    expect(failed.packRetry).toBe(true);

    const ready = summaryView(
      input({
        persona: "scientist",
        pack,
        prerequisites: [{ id: "python", title: "Python", state: "ready", pythonVersion: "3.12.4" }],
      }),
    );
    expect(ready.rows.find((row) => row.label === "Python for plots")?.text).toBe(
      "ready (Python 3.12.4)",
    );
    expect(ready.packRetry).toBe(false);
  });
});

function request(over: Partial<PackRequestView>): PackRequestView {
  return { pack: "science", inFlight: false, response: undefined, ...over };
}

describe("scienceWait (S3, S4)", () => {
  const pending = list({
    packs: [
      {
        id: "science",
        title: "Science",
        description: "",
        packages: [{ source: "npm:pi-molagent", status: "pending" }],
      },
    ],
  } as Partial<ExtensionPacksListResponse>);

  it("is installing while the request is in flight or has not started or answered", () => {
    expect(scienceWait(NO_REQUEST)).toBe("installing");
    expect(scienceWait(request({ inFlight: true }))).toBe("installing");
    expect(scienceWait(request({}))).toBe("installing");
    expect(scienceWait(request({ inFlight: true, response: list() }))).toBe("installing");
  });

  it("is failed when the answer still shows entries pending with automatic installs on: no sync is installing them", () => {
    expect(scienceWait(request({ response: pending }))).toBe("failed");
    expect(summaryPackLine(request({ response: pending })).retry).toBe(true);
  });

  it("is ready once the pack is installed", () => {
    expect(scienceWait(request({ response: list() }))).toBe("ready");
  });

  it("is failed for a rejected request, an ok:false answer, a pack not selected, and installs that will not run", () => {
    const refused: ExtensionPacksSetResponse = {
      type: "extension_packs_set_response",
      requestId: "r2",
      ok: false,
      error: "unknown pack: science",
      autoSync: true,
      selected: [],
      packs: [],
    };
    expect(scienceWait(request({ response: new Error("timed out") }))).toBe("failed");
    expect(scienceWait(request({ response: refused }))).toBe("failed");
    expect(scienceWait(request({ response: list({ selected: ["core"] }) }))).toBe("failed");
    expect(scienceWait(request({ response: { ...pending, autoSync: false } }))).toBe("failed");
  });
});

describe("summaryView: the science rows (S8)", () => {
  const installed: PackRequestView = { pack: "science", inFlight: false, response: list() };
  const rowsAfterPack = (science: SummaryInput["science"]): string[][] => {
    const rows = summaryView(input({ persona: "scientist", pack: installed, science })).rows;
    return rows
      .slice(rows.findIndex((row) => row.label === "Science tools") + 1)
      .map((r) => [r.label, r.text]);
  };
  const KIND = ["Kind of work", "Not chosen. Run /molagent:onboarding in any chat"];
  const SETUP = [
    "Machine setup",
    "Run /molagent:init in a chat to set up this machine's programs and cluster",
  ];

  it("says the skills load when answered, and points at /molagent:init", () => {
    expect(rowsAfterPack("answered")).toEqual([
      ["Kind of work", "Chosen. MolAgent loads the skills for it"],
      SETUP,
    ]);
  });

  it("says not chosen when dismissed, and still points at /molagent:init", () => {
    expect(rowsAfterPack("dismissed")).toEqual([KIND, SETUP]);
  });

  it("says not chosen without the setup row when the command was not run", () => {
    for (const science of ["unavailable", "failed", null] as const) {
      expect(rowsAfterPack(science)).toEqual([KIND]);
    }
  });

  it("has neither row for Coding", () => {
    const labels = summaryView(input({ persona: "coding", science: "answered" })).rows.map(
      (row) => row.label,
    );
    expect(labels).not.toContain("Kind of work");
    expect(labels).not.toContain("Machine setup");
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
