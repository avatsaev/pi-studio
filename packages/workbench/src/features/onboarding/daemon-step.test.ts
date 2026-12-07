import { describe, expect, it } from "vitest";
import { type ConnectionState } from "@av-pi-studio/client";
import { type DaemonEntryView } from "../../host/types.js";
import {
  type FollowInput,
  autoActionKey,
  currentKind,
  daemonCards,
  daemonPrimaryLabel,
  daemonStateKey,
  dialClockRunning,
  followedOutcome,
  staleFailureKey,
  transportFailureOf,
} from "./daemon-step.js";
import { DIAL_LIMIT_MS } from "./onboarding-flow.js";

describe("daemonCards (§ 4, P8)", () => {
  it("offers the four kinds in order, this machine naming its download size", () => {
    const cards = daemonCards(53_000_000);
    expect(cards.map((card) => card.kind)).toEqual(["local", "ssh", "direct", "relay"]);
    expect(cards.map((card) => card.disabled)).toEqual([false, false, false, false]);
    expect(cards[0]?.text).toBe("Runs the daemon here; the app downloads it (about 53 MB)");
  });

  it("rounds the size to whole megabytes, at least one", () => {
    expect(daemonCards(52_600_000)[0]?.text).toContain("about 53 MB");
    expect(daemonCards(1)[0]?.text).toContain("about 1 MB");
  });

  it("disables this machine with its reason where no local daemon can run", () => {
    const [local, ...others] = daemonCards(undefined);
    expect(local).toMatchObject({
      kind: "local",
      disabled: true,
      text: "This system cannot run a local daemon yet",
    });
    expect(others.every((card) => !card.disabled)).toBe(true);
  });

  it("labels the primary button by what it does", () => {
    expect(daemonPrimaryLabel("local")).toBe("Continue");
    expect(daemonPrimaryLabel("ssh")).toBe("Connect");
    expect(daemonPrimaryLabel("direct")).toBe("Connect");
    expect(daemonPrimaryLabel("relay")).toBe("Connect");
  });
});

const failure = (error: string | null, status: ConnectionState = "closed") =>
  transportFailureOf({ status, error, errorReason: null });

describe("transportFailureOf", () => {
  it("is none without an error, while idle (a stale error) and while open", () => {
    expect(failure(null)).toBeNull();
    expect(failure("   ")).toBeNull();
    expect(failure("connection refused", "idle")).toBeNull();
    expect(failure("connection refused", "open")).toBeNull();
  });

  it("codes a relay failure by the SDK's reason and keeps its message", () => {
    expect(
      transportFailureOf({
        status: "connecting",
        error: "The pairing link does not match this daemon.",
        errorReason: "wrong_key",
      }),
    ).toEqual({ code: "wrong_key", message: "The pairing link does not match this daemon." });
  });

  it("maps a direct failure's message to the cause the person can act on", () => {
    expect(
      failure(
        "The daemon at 127.0.0.1:6880 refused the password (401). Enter the password again in Daemons.",
      ),
    ).toEqual({ code: "auth_failed", message: "The daemon refused the password, or needs one." });
    expect(
      failure("The certificate of h:1 was issued by an authority this system does not trust."),
    ).toEqual({
      code: "certificate_rejected",
      message: "The daemon's certificate is not trusted.",
    });
    expect(failure("The daemon at h:1 does not accept this host name (403).")).toEqual({
      code: "host_not_allowed",
      message: "The daemon does not accept this host name.",
    });
  });

  it("shows any other message as written, its first line, capped", () => {
    const refused =
      "Cannot connect to 127.0.0.1:6880: connection refused. Is the daemon running, and is the address right?";
    expect(failure(`${refused}\nat transport`)).toEqual({ code: "unexpected", message: refused });
    const long = failure("x".repeat(500));
    expect(long?.message).toHaveLength(300);
    expect(long?.message.endsWith("…")).toBe(true);
  });

  it("fails at once, while the socket is still connecting", () => {
    expect(failure("Handshake timed out", "connecting")).toMatchObject({ code: "unexpected" });
  });
});

describe("dialClockRunning (O11)", () => {
  const facts = {
    local: { state: "checking" } as const,
    remote: { state: "unknown" } as const,
    connection: "idle" as const,
    handshake: false,
  };

  it("runs from the first dial for an address and a link", () => {
    for (const kind of ["direct", "relay"] as const) {
      expect(dialClockRunning({ ...facts, kind })).toBe(false);
      expect(dialClockRunning({ ...facts, kind, connection: "connecting" })).toBe(true);
      expect(dialClockRunning({ ...facts, kind, connection: "closed" })).toBe(true);
    }
  });

  it("runs from `running` for this machine and an SSH host, not before", () => {
    const running = { state: "running", host: "127.0.0.1", port: 6767 } as const;
    expect(dialClockRunning({ ...facts, kind: "local", local: { state: "starting" } })).toBe(false);
    expect(dialClockRunning({ ...facts, kind: "local", local: running })).toBe(true);
    expect(dialClockRunning({ ...facts, kind: "ssh", remote: { state: "starting" } })).toBe(false);
    expect(dialClockRunning({ ...facts, kind: "ssh", remote: { state: "running" } })).toBe(true);
  });

  it("stops when the connection opened", () => {
    expect(
      dialClockRunning({
        ...facts,
        kind: "direct",
        connection: "open",
        handshake: true,
      }),
    ).toBe(false);
    // Open without `server_info`: still waiting.
    expect(dialClockRunning({ ...facts, kind: "direct", connection: "open" })).toBe(true);
  });
});

describe("followedOutcome", () => {
  const base: FollowInput = {
    kind: "direct",
    mode: "chosen",
    local: { state: "checking" },
    remote: { state: "unknown" },
    autoStartLocal: true,
    connection: "connecting",
    handshake: false,
    transportError: null,
    dialElapsedMs: 0,
    rejection: null,
  };

  it("is the flow's outcome without a rejection", () => {
    expect(followedOutcome(base)).toEqual({ status: "waiting", text: "Connecting" });
    expect(followedOutcome({ ...base, dialElapsedMs: DIAL_LIMIT_MS }).status).toBe("failed");
  });

  it("fails on what connectCurrent rejected with while the states still wait, Retry connecting", () => {
    expect(followedOutcome({ ...base, rejection: "invalid_link" })).toEqual({
      status: "failed",
      reason: "This is not a valid pairing link.",
      retry: { target: "connect" },
    });
  });

  it("keeps the failure the states show, with its own words", () => {
    const outcome = followedOutcome({
      ...base,
      kind: "local",
      local: { state: "failed", reason: "download_failed" },
      rejection: "local_stopped",
    });
    expect(outcome).toMatchObject({ status: "failed", reason: "The download failed" });
  });

  it("is connected whatever was rejected earlier", () => {
    expect(
      followedOutcome({ ...base, connection: "open", handshake: true, rejection: "timeout" }),
    ).toEqual({ status: "connected" });
  });

  it("waits with no current entry, and fails (with no Retry) on a rejection", () => {
    expect(followedOutcome({ ...base, kind: null })).toEqual({
      status: "waiting",
      text: "Connecting",
    });
    expect(followedOutcome({ ...base, kind: null, rejection: "no_current" })).toMatchObject({
      status: "failed",
      retry: null,
    });
  });
});

describe("daemonStateKey and autoActionKey", () => {
  const facts = {
    local: { state: "failed", reason: "download_failed" } as const,
    remote: { state: "failed", reason: "not_healthy" } as const,
  };

  it("names the state of the daemon the kind runs, with its reason", () => {
    expect(daemonStateKey({ ...facts, kind: "local" })).toBe("local:failed:download_failed");
    expect(daemonStateKey({ ...facts, kind: "ssh" })).toBe("ssh:failed:not_healthy");
    expect(daemonStateKey({ ...facts, kind: "direct" })).toBe("");
    expect(
      daemonStateKey({
        kind: "ssh",
        local: facts.local,
        remote: { state: "unsupported", system: "FreeBSD" },
      }),
    ).toBe("ssh:unsupported:FreeBSD");
  });

  it("keys an automatic action by the action and the state it was decided in", () => {
    const stopped = { ...facts, kind: "ssh" as const, remote: { state: "stopped" } as const };
    const start = autoActionKey(
      { target: "remote", call: "start" },
      { ...stopped, connection: "idle" },
    );
    expect(start).toBe(
      autoActionKey({ target: "remote", call: "start" }, { ...stopped, connection: "idle" }),
    );
    expect(start).not.toBe(
      autoActionKey({ target: "remote", call: "update" }, { ...stopped, connection: "idle" }),
    );
    expect(start).not.toBe(
      autoActionKey(
        { target: "remote", call: "start" },
        { ...stopped, remote: { state: "starting" }, connection: "idle" },
      ),
    );
    expect(autoActionKey({ target: "connect" }, { ...stopped, connection: "idle" })).toContain(
      "connect|",
    );
  });
});

describe("currentKind", () => {
  const entries: DaemonEntryView[] = [
    { id: "local", kind: "local", name: "This machine", hasPassword: false },
    { id: "a", kind: "relay", name: "Paired daemon", hasPassword: false },
  ];

  it("is the kind of the current entry, or null", () => {
    expect(currentKind({ currentId: "a", entries })).toBe("relay");
    expect(currentKind({ currentId: "local", entries })).toBe("local");
    expect(currentKind({ currentId: null, entries })).toBeNull();
    expect(currentKind({ currentId: "gone", entries })).toBeNull();
  });
});

describe("staleFailureKey", () => {
  it("keeps ignoring the failure the run began with while the state is still that one", () => {
    expect(staleFailureKey("local:failed:download_failed", "local:failed:download_failed")).toBe(
      "local:failed:download_failed",
    );
  });

  it("stops ignoring it once the state left it, so the same failure again ends the retry", () => {
    const afterDownloading = staleFailureKey("local:failed:download_failed", "local:downloading:");
    expect(afterDownloading).toBeNull();
    expect(staleFailureKey(afterDownloading, "local:failed:download_failed")).toBeNull();
  });

  it("has nothing to ignore when the run began without a failure", () => {
    expect(staleFailureKey(null, "local:failed:download_failed")).toBeNull();
  });
});
