import { describe, expect, it } from "vitest";

import { SERVER_FEATURES } from "./client-capabilities.js";
import {
  agentStreamEventSchema,
  sessionMessageSchema,
  steerForceRequestSchema,
  steerForceResponseSchema,
  steerRetractRequestSchema,
  steerRetractResponseSchema,
} from "./messages.js";

const ids = { requestId: "r1", agentId: "a1" };

describe("steering controls wire", () => {
  it("advertises the feature flag", () => {
    expect(SERVER_FEATURES.steeringControls).toBe("steeringControls");
  });

  it("queue_update validates with and without ids", () => {
    expect(
      agentStreamEventSchema.safeParse({ kind: "queue_update", steering: ["a"], followUp: [] })
        .success,
    ).toBe(true);
    const withIds = agentStreamEventSchema.parse({
      kind: "queue_update",
      steering: ["a", "b"],
      followUp: ["c"],
      steeringIds: ["m1", null],
      followUpIds: ["m2"],
    });
    expect(withIds).toMatchObject({ steeringIds: ["m1", null], followUpIds: ["m2"] });
    expect(
      agentStreamEventSchema.safeParse({ kind: "queue_update", steeringIds: [1] }).success,
    ).toBe(false);
  });

  it("user_message_retracted needs a messageId", () => {
    expect(
      agentStreamEventSchema.safeParse({ kind: "user_message_retracted", messageId: "m1" }).success,
    ).toBe(true);
    expect(agentStreamEventSchema.safeParse({ kind: "user_message_retracted" }).success).toBe(
      false,
    );
  });

  it("retract request requires messageId", () => {
    expect(
      steerRetractRequestSchema.safeParse({ type: "steer_retract_request", ...ids, messageId: "m" })
        .success,
    ).toBe(true);
    expect(
      steerRetractRequestSchema.safeParse({ type: "steer_retract_request", ...ids }).success,
    ).toBe(false);
  });

  it("force request accepts a messageId and works without one", () => {
    expect(
      steerForceRequestSchema.safeParse({ type: "steer_force_request", ...ids, messageId: "m" })
        .success,
    ).toBe(true);
    expect(steerForceRequestSchema.safeParse({ type: "steer_force_request", ...ids }).success).toBe(
      true,
    );
  });

  it("retract response accepts the spec shapes and rejects an unknown reason", () => {
    const type = "steer_retract_response";
    expect(
      steerRetractResponseSchema.safeParse({
        type,
        ...ids,
        ok: true,
        text: "hi",
        images: [{ mimeType: "image/png", data: "AAAA" }],
      }).success,
    ).toBe(true);
    expect(
      steerRetractResponseSchema.safeParse({ type, ...ids, ok: false, reason: "not_queued" })
        .success,
    ).toBe(true);
    expect(
      steerRetractResponseSchema.safeParse({ type, ...ids, ok: false, reason: "busy" }).success,
    ).toBe(false);
  });

  it("force response accepts the spec shapes and rejects an unknown reason", () => {
    const type = "steer_force_response";
    expect(steerForceResponseSchema.safeParse({ type, ...ids, ok: true }).success).toBe(true);
    for (const reason of ["not_queued", "compacting", "cancel_timeout"]) {
      expect(steerForceResponseSchema.safeParse({ type, ...ids, ok: false, reason }).success).toBe(
        true,
      );
    }
    expect(
      steerForceResponseSchema.safeParse({ type, ...ids, ok: false, reason: "busy", text: "t" })
        .success,
    ).toBe(true);
    expect(
      steerForceResponseSchema.safeParse({ type, ...ids, ok: false, reason: "nope" }).success,
    ).toBe(false);
  });

  it("the new messages are in the session message registry", () => {
    expect(sessionMessageSchema.safeParse({ type: "steer_force_request", ...ids }).success).toBe(
      true,
    );
    expect(
      sessionMessageSchema.safeParse({ type: "steer_retract_request", ...ids, messageId: "m" })
        .success,
    ).toBe(true);
    expect(sessionMessageSchema.safeParse({ type: "steer_retract_request", ...ids }).success).toBe(
      false,
    );
  });
});
