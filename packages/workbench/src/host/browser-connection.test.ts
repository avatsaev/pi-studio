import { describe, expect, it } from "vitest";
import {
  createBrowserTransport,
  DIRECT_REFUSAL,
  sameOriginDaemonUrl,
} from "./browser-connection.js";

const DEV_URL = "ws://localhost:5173/daemon-ws";

describe("browser host transport", () => {
  it("refuses every target without the developer switch", () => {
    expect(() => createBrowserTransport({ url: "ws://box:6767" })).toThrow(DIRECT_REFUSAL);
    expect(() => createBrowserTransport({ url: DEV_URL })).toThrow(DIRECT_REFUSAL);
  });

  it("dials only the same-origin proxy under the developer switch", () => {
    expect(createBrowserTransport({ url: DEV_URL }, DEV_URL)).toBeUndefined();
    expect(() => createBrowserTransport({ url: "ws://box:6767" }, DEV_URL)).toThrow(DIRECT_REFUSAL);
  });

  it("derives the same-origin URL from the page location", () => {
    expect(sameOriginDaemonUrl({ protocol: "http:", host: "localhost:5173" })).toBe(DEV_URL);
    expect(sameOriginDaemonUrl({ protocol: "https:", host: "a.b" })).toBe("wss://a.b/daemon-ws");
  });
});
