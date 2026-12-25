import { beforeEach, describe, expect, it, vi } from "vitest";
import { installHost, resetHostForTests } from "./install.js";
import { applyConnectIntent } from "../hooks/use-connection.js";
import { startAgentDeepLinkBoot } from "../hooks/use-agent-deep-link-boot.js";
import { applyPendingAgentDeepLink } from "../features/sessions/apply-agent-deep-link.js";
import { useConnectionStore } from "../lib/connection/connection-store.js";
import { useDeepLinkStore } from "../stores/deep-link-store.js";
import { useSessionStore } from "../stores/session-store.js";
import { resetLayoutStore, resetSessionStore, resetTabStore } from "../test/reset-stores.js";
import { createTestHost } from "../test/test-host.js";

function fields(initialHost = "ws://127.0.0.1:6767") {
  const state = { host: initialHost, cwd: "" };
  const connect = vi.fn();
  return {
    state,
    connect,
    deps: {
      setHost: (v: string) => void (state.host = v),
      setCwd: (v: string) => void (state.cwd = v),
      fields: () => state,
      connect,
    },
  };
}

describe("applying a connect intent", () => {
  it("boots from the installed host's initial intent, read once", () => {
    resetHostForTests();
    const host = createTestHost({ connectIntent: { url: "box:6767", connect: true } });
    installHost(host);
    const f = fields();

    applyConnectIntent(host.launch.initialConnect(), f.deps);

    expect(f.connect).toHaveBeenCalledWith({ url: "box:6767" });
    expect(host.calls.filter((c) => c.member === "launch.initialConnect")).toHaveLength(1);
  });

  it("does nothing for no intent", () => {
    const f = fields();
    applyConnectIntent(null, f.deps);
    expect(f.state.host).toBe("ws://127.0.0.1:6767");
    expect(f.connect).not.toHaveBeenCalled();
  });

  it("pre-fills only when connect is false", () => {
    const f = fields();
    applyConnectIntent({ url: "box:6767", cwd: "/w", connect: false }, f.deps);
    expect(f.state).toEqual({ host: "box:6767", cwd: "/w" });
    expect(f.connect).not.toHaveBeenCalled();
  });

  it("connects to a plain address, and to the current host without a url", () => {
    const f = fields();
    applyConnectIntent({ url: "box:6767", connect: true }, f.deps);
    expect(f.connect).toHaveBeenCalledWith({ url: "box:6767" });

    const g = fields();
    applyConnectIntent({ connect: true }, g.deps);
    expect(g.connect).toHaveBeenCalledWith({ url: "ws://127.0.0.1:6767" });
  });
});

describe("agent deep link through the host", () => {
  beforeEach(() => {
    resetHostForTests();
    resetSessionStore();
    resetTabStore();
    resetLayoutStore();
    useDeepLinkStore.setState({ pendingAgentId: undefined, restored: false });
    useConnectionStore.setState({ status: "idle" });
  });

  it("stores the boot-time link and waits for restore", () => {
    const host = createTestHost({ agentDeepLink: "a1" });
    const apply = vi.fn();
    const stop = startAgentDeepLinkBoot(host.launch.agentDeepLink, apply);
    expect(useDeepLinkStore.getState().pendingAgentId).toBe("a1");
    expect(apply).not.toHaveBeenCalled();
    stop();
  });

  it("applies a link delivered through subscribe once connected and restored", () => {
    const host = createTestHost();
    const apply = vi.fn();
    const stop = startAgentDeepLinkBoot(host.launch.agentDeepLink, apply);
    useConnectionStore.setState({ status: "open" });
    useDeepLinkStore.getState().markRestored();

    host.emitAgentDeepLink("a2");

    expect(useDeepLinkStore.getState().pendingAgentId).toBe("a2");
    expect(apply).toHaveBeenCalledTimes(1);
    stop();
    host.emitAgentDeepLink("a3");
    expect(apply).toHaveBeenCalledTimes(1);
  });

  it("consumes the source after applying and after rejecting a target", () => {
    const host = createTestHost();
    installHost(host);
    const id = useSessionStore.getState().createSession("/work");
    useSessionStore.getState().bindAgent(id, "known");

    useDeepLinkStore.getState().set("known");
    applyPendingAgentDeepLink();
    expect(useSessionStore.getState().activeSessionId).toBe(id);

    useDeepLinkStore.getState().set("missing");
    applyPendingAgentDeepLink();

    expect(host.calls.filter((c) => c.member === "launch.agentDeepLink.consume")).toHaveLength(2);
  });
});
