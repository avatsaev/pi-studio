import { beforeEach, describe, expect, it } from "vitest";
import { installHost, resetHostForTests } from "../../host/install.js";
import {
  type DaemonSettings,
  type HostDaemons,
  type LocalDaemonState,
  type RemoteDaemonState,
} from "../../host/types.js";
import { DaemonError, createTestDaemons } from "../../test/test-daemons.js";
import { createTestHost } from "../../test/test-host.js";
import { DaemonsScreen } from "./DaemonsScreen.js";
import {
  copyCommand,
  openEntry,
  refreshesOnOpen,
  remoteConfirmMessage,
  remoteNeedsConfirm,
  removeConfirmMessage,
  removeEntry,
  RESTART_CONFIRM_MESSAGE,
  runLocalAction,
  runRemoteAction,
  runRemoteActionAsking,
  runLocalActionAsking,
  saveAutoStart,
  STOP_CONFIRM_MESSAGE,
  stopNeedsConfirm,
} from "./daemons-screen-actions.js";

function registry() {
  return createTestDaemons({
    entries: [
      { id: "b", kind: "direct", name: "Build box", address: "ws://10.0.0.2:6767" },
      { id: "c", kind: "relay", name: "Office", pairingLink: "pi-studio://pair?x=1" },
    ],
    currentId: "b",
  });
}

function ids(daemons: HostDaemons): string[] {
  return daemons.snapshot().entries.map((e) => e.id);
}

describe("removeEntry", () => {
  it("asks, naming the entry, and removes nothing on no", async () => {
    const daemons = registry();
    const host = createTestHost({ confirms: [false], daemons });

    const outcome = await removeEntry(daemons, host.dialogs, { id: "b", name: "Build box" });

    expect(outcome).toBeNull();
    expect(host.calls).toEqual([
      { member: "dialogs.confirm", args: [removeConfirmMessage("Build box")] },
    ]);
    expect(removeConfirmMessage("Build box")).toContain('"Build box"');
    expect(ids(daemons)).toEqual(["local", "b", "c"]);
  });

  it("removes the entry on yes", async () => {
    const daemons = registry();
    const host = createTestHost({ confirms: [true], daemons });

    expect(await removeEntry(daemons, host.dialogs, { id: "b", name: "Build box" })).toBeNull();

    expect(ids(daemons)).toEqual(["local", "c"]);
  });

  it("reports the code when the host refuses", async () => {
    const daemons = registry();
    const host = createTestHost({ confirms: [true], daemons });

    expect(await removeEntry(daemons, host.dialogs, { id: "local", name: "This machine" })).toBe(
      "local_not_removable",
    );
    expect(await removeEntry(daemons, host.dialogs, { id: "gone", name: "Gone" })).toBe(
      "not_found",
    );
    expect(ids(daemons)).toEqual(["local", "b", "c"]);
  });
});

describe("runLocalAction", () => {
  it("starts the daemon and lets the state change report the outcome", async () => {
    const daemons = registry();

    expect(await runLocalAction(daemons, "start")).toBeNull();
    expect(daemons.snapshot().local.state).toBe("starting");
    await daemons.settled();
    expect(daemons.snapshot().local.state).toBe("running");
  });

  it("reports busy while another action runs", async () => {
    const daemons = registry();
    await runLocalAction(daemons, "start");

    expect(await runLocalAction(daemons, "restart")).toBe("busy");
    await daemons.settled();
  });

  it("reports what an outdated daemon rejects with, for start and for refresh alike", async () => {
    const daemons = createTestDaemons({ local: { state: "outdated", version: "0.0.1" } });

    expect(await runLocalAction(daemons, "start")).toBe("outdated");
    const unsupported = createTestDaemons({ local: { state: "unsupported" } });
    expect(await runLocalAction(unsupported, "refresh")).toBe("unsupported");
  });

  it("reports unexpected for a rejection that carries no known code", async () => {
    const daemons = registry();
    const broken: HostDaemons = {
      ...daemons,
      local: { ...daemons.local, stop: () => Promise.reject(new Error("socket closed")) },
    };

    expect(await runLocalAction(broken, "stop")).toBe("unexpected");
  });
});

describe("refreshesOnOpen", () => {
  it("does not re-read a failed install: the read would install again before Retry", () => {
    for (const reason of ["download_failed", "checksum_mismatch", "install_failed"] as const) {
      expect(refreshesOnOpen({ state: "failed", reason })).toBe(false);
    }
  });

  it("re-reads every other state, a failed start included", () => {
    const states: LocalDaemonState[] = [
      { state: "failed", reason: "not_healthy" },
      { state: "failed", reason: "timeout" },
      { state: "failed", reason: "spawn_failed" },
      { state: "stopped" },
      { state: "running", host: "127.0.0.1", port: 6767 },
      { state: "outdated", version: "0.0.100" },
      { state: "checking" },
      { state: "downloading", received: 1, total: 2 },
      { state: "installing" },
    ];
    for (const state of states) expect(refreshesOnOpen(state), state.state).toBe(true);
  });
});

describe("update", () => {
  it("updates the local daemon: updating, then the outcome", async () => {
    const daemons = createTestDaemons({ local: { state: "outdated", version: "0.0.1" } });

    expect(await runLocalAction(daemons, "update")).toBeNull();
    expect(daemons.snapshot().local.state).toBe("updating");
    expect(await runLocalAction(daemons, "update")).toBe("busy");
    await daemons.settled();
    expect(daemons.snapshot().local.state).toBe("running");
  });

  it("updates the current SSH entry's daemon", async () => {
    const daemons = createTestDaemons({
      entries: [{ id: "s", kind: "ssh", name: "Box", host: "box" }],
      currentId: "s",
      remote: { state: "outdated", version: "0.0.1" },
      remoteUpdateOutcome: { state: "failed", reason: "install_failed", output: "EACCES" },
    });

    expect(await runRemoteAction(daemons, "update")).toBeNull();
    expect(daemons.snapshot().remote?.state).toBe("installing");
    await daemons.settled();
    expect(daemons.snapshot().remote).toEqual({
      state: "failed",
      reason: "install_failed",
      output: "EACCES",
    });
  });

  it("refuses a remote update when the current entry is not ssh", async () => {
    expect(await runRemoteAction(registry(), "update")).toBe("wrong_kind");
  });
});

describe("openEntry", () => {
  it("switches to the entry", () => {
    const daemons = registry();

    void openEntry(daemons, "c");

    expect(daemons.switches).toEqual(["c"]);
  });

  it("reports an entry that no longer exists", async () => {
    const daemons = registry();
    const missing: HostDaemons = {
      ...daemons,
      switchTo: () => Promise.reject(new DaemonError("not_found")),
    };

    expect(await openEntry(missing, "zzz")).toBe("not_found");
  });
});

function recording() {
  const daemons = registry();
  const patches: Array<Partial<DaemonSettings>> = [];
  const wrapped: HostDaemons = {
    ...daemons,
    setSettings: (patch) => {
      patches.push(patch);
      return daemons.setSettings(patch);
    },
  };
  return { daemons, wrapped, patches };
}

describe("settings", () => {
  it("saves the auto-start switch", async () => {
    const { daemons, wrapped, patches } = recording();

    expect(await saveAutoStart(wrapped, false)).toBeNull();

    expect(patches).toEqual([{ autoStartLocalDaemon: false }]);
    expect(daemons.snapshot().settings.autoStartLocalDaemon).toBe(false);
  });

  it("returns the host's reason for a refused value and changes nothing", async () => {
    const daemons = registry();
    const refusing: HostDaemons = {
      ...daemons,
      setSettings: () => Promise.reject(new Error("The app could not write its settings.")),
    };

    expect(await saveAutoStart(refusing, false)).toBe("The app could not write its settings.");
    expect(daemons.snapshot().settings.autoStartLocalDaemon).toBe(true);
  });
});

describe("DaemonsScreen mount", () => {
  beforeEach(() => resetHostForTests());

  it("renders nothing when the host has no registry", () => {
    installHost(createTestHost());

    expect(DaemonsScreen()).toBeNull();
  });

  it("renders the screen when the host has a registry", () => {
    installHost(createTestHost({ daemons: registry() }));

    expect(DaemonsScreen()).not.toBeNull();
  });
});

describe("stopNeedsConfirm", () => {
  it("asks only for Stop on the current entry while connected", () => {
    expect(stopNeedsConfirm("stop", true, "open")).toBe(true);
    expect(stopNeedsConfirm("stop", false, "open")).toBe(false);
    expect(stopNeedsConfirm("stop", true, "closed")).toBe(false);
    expect(stopNeedsConfirm("restart", true, "open")).toBe(false);
  });
});

function dialogs(answer: boolean, asked: string[]) {
  return {
    confirm: async (message: string) => (asked.push(message), answer),
    alert: async () => {},
  };
}

describe("runLocalActionAsking", () => {
  it("stops after a yes", async () => {
    const daemons = createTestDaemons({ local: { state: "running", host: "h", port: 1 } });
    const asked: string[] = [];

    expect(await runLocalActionAsking(daemons, dialogs(true, asked), "stop", true)).toBeNull();

    expect(asked).toEqual([STOP_CONFIRM_MESSAGE]);
    expect(["stopping", "stopped"]).toContain(daemons.snapshot().local.state);
  });

  it("does nothing after a no", async () => {
    const daemons = createTestDaemons({ local: { state: "running", host: "h", port: 1 } });

    expect(await runLocalActionAsking(daemons, dialogs(false, []), "stop", true)).toBeNull();

    expect(daemons.snapshot().local.state).toBe("running");
  });

  it("does not ask when not told to", async () => {
    const daemons = createTestDaemons({ local: { state: "running", host: "h", port: 1 } });
    const asked: string[] = [];

    await runLocalActionAsking(daemons, dialogs(false, asked), "stop", false);

    expect(asked).toEqual([]);
  });
});

function sshRegistry(remote: RemoteDaemonState) {
  return createTestDaemons({
    entries: [{ id: "s", kind: "ssh", name: "Box", host: "box" }],
    currentId: "s",
    remote,
  });
}

describe("runRemoteAction", () => {
  it("starts the remote daemon and lets the state change report the outcome", async () => {
    const daemons = sshRegistry({ state: "stopped" });

    expect(await runRemoteAction(daemons, "start")).toBeNull();
    expect(daemons.snapshot().remote?.state).toBe("starting");
    await daemons.settled();
    expect(daemons.snapshot().remote?.state).toBe("running");
  });

  it("reports what a missing or outdated daemon rejects a start with", async () => {
    expect(await runRemoteAction(sshRegistry({ state: "not_installed" }), "start")).toBe(
      "not_installed",
    );
    expect(
      await runRemoteAction(sshRegistry({ state: "outdated", version: "0.0.1" }), "start"),
    ).toBe("outdated");
  });

  it("installs on the host: installing, then the outcome, and refuses a second install meanwhile", async () => {
    const daemons = sshRegistry({ state: "not_installed" });

    expect(await runRemoteAction(daemons, "install")).toBeNull();
    expect(daemons.snapshot().remote).toEqual({ state: "installing", stage: "downloading" });
    expect(await runRemoteAction(daemons, "install")).toBe("busy");
    await daemons.settled();
    expect(daemons.snapshot().remote?.state).toBe("running");
  });

  it("installs again after a failed install, and only then", async () => {
    const failed = createTestDaemons({
      entries: [{ id: "s", kind: "ssh", name: "Box", host: "box" }],
      currentId: "s",
      remote: { state: "failed", reason: "send_failed", output: "No space left" },
    });
    expect(await runRemoteAction(failed, "install")).toBeNull();
    expect(await runRemoteAction(sshRegistry({ state: "running" }), "install")).toBe(
      "install_not_offered",
    );
    expect(
      await runRemoteAction(sshRegistry({ state: "failed", reason: "timeout" }), "install"),
    ).toBe("install_not_offered");
    expect(
      await runRemoteAction(sshRegistry({ state: "unsupported", system: "Windows" }), "install"),
    ).toBe("unsupported");
  });

  it("probes again on refresh and reports busy while a probe runs", async () => {
    expect(await runRemoteAction(sshRegistry({ state: "not_installed" }), "refresh")).toBeNull();
    expect(await runRemoteAction(sshRegistry({ state: "checking" }), "refresh")).toBe("busy");
  });

  it("reports wrong_kind when the current entry is not ssh", async () => {
    expect(await runRemoteAction(registry(), "refresh")).toBe("wrong_kind");
  });
});

/** The host's remote members, each noting that it was called. */
function recorded(daemons: HostDaemons): { daemons: HostDaemons; called: string[] } {
  const called: string[] = [];
  const track = (member: keyof HostDaemons["remote"]) => () => {
    called.push(member);
    return daemons.remote[member]();
  };
  return {
    called,
    daemons: {
      ...daemons,
      remote: {
        start: track("start"),
        refresh: track("refresh"),
        install: track("install"),
        update: track("update"),
        stop: track("stop"),
        restart: track("restart"),
      },
    },
  };
}

describe("remoteNeedsConfirm", () => {
  it("asks for Stop and Restart only, whatever the connection is", () => {
    expect(remoteNeedsConfirm("stop")).toBe(true);
    expect(remoteNeedsConfirm("restart")).toBe(true);
    for (const call of ["start", "refresh", "install", "update"] as const) {
      expect(remoteNeedsConfirm(call), call).toBe(false);
    }
  });

  it("says the same words as the local Stop for Stop, and that Restart stops the agents while it restarts", () => {
    expect(remoteConfirmMessage("stop")).toBe(STOP_CONFIRM_MESSAGE);
    expect(remoteConfirmMessage("stop")).toBe("Agents running on this daemon will stop.");
    expect(remoteConfirmMessage("restart")).toBe(RESTART_CONFIRM_MESSAGE);
    expect(RESTART_CONFIRM_MESSAGE).toBe(
      "Agents running on this daemon will stop while it restarts.",
    );
  });
});

describe("runRemoteActionAsking", () => {
  it("asks with the Stop text, then stops the daemon on a yes", async () => {
    const { daemons, called } = recorded(sshRegistry({ state: "running" }));
    const asked: string[] = [];

    expect(await runRemoteActionAsking(daemons, dialogs(true, asked), "stop")).toBeNull();

    expect(asked).toEqual([STOP_CONFIRM_MESSAGE]);
    expect(called).toEqual(["stop"]);
    expect(daemons.snapshot().remote?.state).toBe("stopping");
  });

  it("asks with the Restart text, then restarts the daemon on a yes", async () => {
    const { daemons, called } = recorded(sshRegistry({ state: "running" }));
    const asked: string[] = [];

    expect(await runRemoteActionAsking(daemons, dialogs(true, asked), "restart")).toBeNull();

    expect(asked).toEqual([RESTART_CONFIRM_MESSAGE]);
    expect(called).toEqual(["restart"]);
    expect(daemons.snapshot().remote?.state).toBe("starting");
  });

  it("maps a refusal after a yes to its failure code", async () => {
    const asked: string[] = [];
    const yes = dialogs(true, asked);

    expect(await runRemoteActionAsking(sshRegistry({ state: "stopped" }), yes, "stop")).toBe(
      "stop_not_offered",
    );
    expect(
      await runRemoteActionAsking(
        sshRegistry({ state: "outdated", version: "0.0.1" }),
        yes,
        "restart",
      ),
    ).toBe("restart_not_offered");
    expect(await runRemoteActionAsking(sshRegistry({ state: "checking" }), yes, "stop")).toBe(
      "busy",
    );
    expect(await runRemoteActionAsking(registry(), yes, "restart")).toBe("wrong_kind");
    expect(asked).toHaveLength(4);
  });

  it("calls no host member and answers null after a no", async () => {
    const { daemons, called } = recorded(sshRegistry({ state: "running" }));
    const asked: string[] = [];

    expect(await runRemoteActionAsking(daemons, dialogs(false, asked), "stop")).toBeNull();
    expect(await runRemoteActionAsking(daemons, dialogs(false, asked), "restart")).toBeNull();

    expect(asked).toEqual([STOP_CONFIRM_MESSAGE, RESTART_CONFIRM_MESSAGE]);
    expect(called).toEqual([]);
    expect(daemons.snapshot().remote?.state).toBe("running");
  });

  it("never asks for Start, Retry's probe, Install or Update", async () => {
    const states: Array<[Parameters<typeof runRemoteActionAsking>[2], RemoteDaemonState]> = [
      ["start", { state: "stopped" }],
      ["refresh", { state: "failed", reason: "stop_failed" }],
      ["install", { state: "not_installed" }],
      ["update", { state: "outdated", version: "0.0.1" }],
    ];
    for (const [call, remote] of states) {
      const { daemons, called } = recorded(sshRegistry(remote));
      const asked: string[] = [];

      expect(await runRemoteActionAsking(daemons, dialogs(false, asked), call), call).toBeNull();

      expect(asked, call).toEqual([]);
      expect(called, call).toEqual([call]);
    }
  });
});

describe("copyCommand", () => {
  it("writes the command to the host's clipboard", async () => {
    const written: string[] = [];
    const clipboard = { writeText: async (text: string) => void written.push(text) };

    expect(await copyCommand(clipboard, "pi-studio --version")).toBeNull();
    expect(written).toEqual(["pi-studio --version"]);
  });

  it("reports unexpected when the clipboard refuses", async () => {
    const host = createTestHost({ clipboardFails: true });

    expect(await copyCommand(host.clipboard, "pi-studio --version")).toBe("unexpected");
  });
});
