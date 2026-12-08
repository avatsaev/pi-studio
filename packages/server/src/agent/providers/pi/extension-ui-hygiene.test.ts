import { describe, expect, it, vi } from "vitest";

import { AgentUiService } from "../../agent-ui/agent-ui-service.js";
import { MAX_HELD_EVENTS } from "../../held-events.js";
import { PiAgentClient } from "./agent.js";
import type { ProviderUiRequest } from "../../provider-contract.js";
import type { PiRpcTransport, PiTransportSpawnArgs } from "./rpc-transport.js";

/**
 * Extension UI text hygiene (features/extension-surfaces.md § Daemon): ANSI removed from every
 * string of a request, a styled `select` answer mapped back to the extension's own option string,
 * and requests raised before the first subscriber held for it.
 */

/** A transport the test drives by hand; every `notify` keeps its params. */
class UiTransport implements PiRpcTransport {
  readonly notifyCalls: { command: string; params?: Record<string, unknown> }[] = [];
  private readonly eventCbs = new Set<(event: unknown) => void>();

  constructor(readonly spawnArgs: PiTransportSpawnArgs) {}

  request(command: string): Promise<unknown> {
    return Promise.resolve(command === "get_state" ? { sessionFile: "/tmp/ui.jsonl" } : {});
  }
  notify(command: string, params?: Record<string, unknown>): void {
    this.notifyCalls.push({ command, params });
  }
  onEvent(cb: (event: unknown) => void): () => void {
    this.eventCbs.add(cb);
    return () => this.eventCbs.delete(cb);
  }
  close(): Promise<void> {
    return Promise.resolve();
  }
  fire(event: unknown): void {
    for (const cb of this.eventCbs) cb(event);
  }
}

async function openSession(logger?: { warn: (...args: unknown[]) => void }) {
  const spawns: UiTransport[] = [];
  const client = new PiAgentClient({
    command: ["pi", "--mode", "rpc"],
    transportFactory: (args) => {
      const transport = new UiTransport(args);
      spawns.push(transport);
      return transport;
    },
    binaryResolver: () => true,
    ...(logger ? { logger: { info: vi.fn(), error: vi.fn(), ...logger } } : {}),
  });
  const session = await client.createSession({ provider: "pi", cwd: "/work" });
  const transport = spawns[0] as UiTransport;
  const requests: ProviderUiRequest[] = [];
  return {
    session,
    transport,
    requests,
    listen: () => session.onUiRequest?.((req) => requests.push(req)),
  };
}

const STYLED = "\u001b[38;5;5mstyled\u001b[39m";

describe("ANSI removed from extension UI requests", () => {
  it("cleans every string at any depth and leaves other values and the envelope alone", async () => {
    const { transport, requests, listen } = await openSession();
    listen();
    transport.fire({
      type: "extension_ui_request",
      id: "r1",
      method: "setWidget",
      widgetKey: `k${STYLED}`,
      widgetLines: [`line ${STYLED}`, "plain"],
      widgetPlacement: "aboveEditor",
      extra: { nested: [{ text: `deep ${STYLED}` }], count: 3, flag: true, none: null },
    });

    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      requestId: "r1",
      method: "setWidget",
      surfaceKey: "widget:kstyled",
      payload: {
        widgetKey: "kstyled",
        widgetLines: ["line styled", "plain"],
        widgetPlacement: "aboveEditor",
        extra: { nested: [{ text: "deep styled" }], count: 3, flag: true, none: null },
      },
    });
  });

  it("cleans a status text and a notification message", async () => {
    const { transport, requests, listen } = await openSession();
    listen();
    transport.fire({
      type: "extension_ui_request",
      id: "r1",
      method: "setStatus",
      statusKey: "probe",
      statusText: STYLED,
    });
    transport.fire({
      type: "extension_ui_request",
      id: "r2",
      method: "notify",
      message: `report\nline ${STYLED}`,
      notifyType: "info",
    });
    expect(requests.map((r) => r.payload)).toEqual([
      { statusKey: "probe", statusText: "styled" },
      { message: "report\nline styled", notifyType: "info" },
    ]);
  });
});

describe("a styled select", () => {
  const select = (id: string, options: string[]) => ({
    type: "extension_ui_request",
    id,
    method: "select",
    title: `pick ${STYLED}`,
    options,
  });

  it("offers cleaned options and sends the original string back for the chosen one", async () => {
    const { session, transport, requests, listen } = await openSession();
    listen();
    transport.fire(select("s1", [STYLED, "plain"]));
    expect(requests[0]?.payload).toEqual({ title: "pick styled", options: ["styled", "plain"] });

    session.respondToUi?.("s1", { value: "styled" });

    expect(transport.notifyCalls).toEqual([
      { command: "extension_ui_response", params: { value: STYLED, id: "s1" } },
    ]);
  });

  it("sends an unstyled option, a cancel and an unstyled select unchanged", async () => {
    const { session, transport, listen } = await openSession();
    listen();
    transport.fire(select("s1", [STYLED, "plain"]));
    transport.fire(select("s2", [STYLED]));
    transport.fire({ ...select("s3", ["a", "b"]), title: "no styling" });

    session.respondToUi?.("s1", { value: "plain" });
    session.respondToUi?.("s2", { cancelled: true });
    session.respondToUi?.("s3", { value: "b" });

    expect(transport.notifyCalls.map((c) => c.params)).toEqual([
      { value: "plain", id: "s1" },
      { cancelled: true, id: "s2" },
      { value: "b", id: "s3" },
    ]);
  });

  it("maps back once only, and never lets a response body override the envelope id", async () => {
    const { session, transport, listen } = await openSession();
    listen();
    transport.fire(select("s1", [STYLED]));
    session.respondToUi?.("s1", { value: "styled", ...({ id: "other" } as object) });
    session.respondToUi?.("s1", { value: "styled" });

    expect(transport.notifyCalls.map((c) => c.params)).toEqual([
      { value: STYLED, id: "s1" },
      { value: "styled", id: "s1" },
    ]);
  });

  it("the first of two options that clean to the same text wins", async () => {
    const { session, transport, listen } = await openSession();
    listen();
    const first = `\u001b[1mdup\u001b[22m`;
    const second = `\u001b[3mdup\u001b[23m`;
    transport.fire(select("s1", [first, second]));
    session.respondToUi?.("s1", { value: "dup" });
    expect(transport.notifyCalls[0]?.params).toEqual({ value: first, id: "s1" });
  });
});

describe("requests before the first subscriber", () => {
  it("are delivered to it first, in order, then the live ones follow", async () => {
    const { transport, requests, session } = await openSession();
    for (const [id, key] of [
      ["r1", "one"],
      ["r2", "two"],
    ] as const) {
      transport.fire({
        type: "extension_ui_request",
        id,
        method: "setStatus",
        statusKey: key,
        statusText: STYLED,
      });
    }
    session.onUiRequest?.((req) => requests.push(req));
    transport.fire({ type: "extension_ui_request", id: "r3", method: "notify", message: "live" });

    expect(requests.map((r) => r.requestId)).toEqual(["r1", "r2", "r3"]);
    expect(requests[0]?.surfaceKey).toBe("status:one");
    expect(requests[0]?.payload).toMatchObject({ statusText: "styled" });
  });

  it("are bounded: the 257th drops the oldest and one warning is logged", async () => {
    const warn = vi.fn();
    const { transport, requests, listen } = await openSession({ warn });
    for (let i = 0; i < MAX_HELD_EVENTS + 2; i++) {
      transport.fire({ type: "extension_ui_request", id: `r${i}`, method: "notify", message: "m" });
    }
    listen();
    expect(requests).toHaveLength(MAX_HELD_EVENTS);
    expect(requests[0]?.requestId).toBe("r2");
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe("a status set before the daemon attaches", () => {
  it("reaches the UI service and is listed as a surface, without ANSI codes", async () => {
    const { session, transport } = await openSession();
    // Pi runs `session_start` handlers while the session is still being created.
    transport.fire({
      type: "extension_ui_request",
      id: "r1",
      method: "setStatus",
      statusKey: "probe",
      statusText: STYLED,
    });

    const service = new AgentUiService({ broadcast: () => {}, getActiveSessions: () => [] });
    service.attach("agent-1", session);

    expect(service.listSurfaces("agent-1")).toMatchObject([
      { surfaceKey: "status:probe", payload: { statusText: "styled" } },
    ]);
  });
});
