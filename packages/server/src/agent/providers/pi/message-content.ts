import { stripAnsi } from "@av-pi-studio/protocol";
import type { AgentStreamEvent } from "@av-pi-studio/protocol";

import { trimJson } from "./tool-arguments.js";

/**
 * Readers for a Pi message's `content` (a string, or an array of `{type:"text"}` / `{type:"image"}`
 * blocks), shared by the live event mapper and the session-file hydration so both show the same text.
 */

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

/** The text blocks of `content` joined; a string `content` is its own text. */
export function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter((block): block is { type: string; text?: string } => asRecord(block).type === "text")
    .map((block) => block.text ?? "")
    .join("");
}

/** Extract `ImageContent` blocks (`{type:"image", data, mimeType}`, session-format.md) from a
 * persisted message's `content` array back into the client's `ImageAttachment` shape
 * (`{mimeType, data}`, protocol `imageAttachmentSchema`) — the inverse of `toPiImages()`
 * (`agent.ts`), which is how they got written into Pi's session file in the first place. Returns
 * `undefined` (not `[]`) when there are none, matching the live `user_message` event's shape
 * (`opts.images` is `undefined` for a text-only prompt — `session-operations.ts`). */
export function imagesOf(content: unknown): { mimeType?: string; data?: string }[] | undefined {
  if (!Array.isArray(content)) return undefined;
  const images = content
    .filter(
      (block): block is { type: string; data?: string; mimeType?: string } =>
        asRecord(block).type === "image",
    )
    .map((block) => ({ mimeType: block.mimeType, data: block.data }));
  return images.length > 0 ? images : undefined;
}

/** A `custom_message` event from a Pi custom message's `customType`, `content` and `details` (live or persisted). */
export function customMessageEvent(
  customType: string,
  content: unknown,
  details?: unknown,
): Extract<AgentStreamEvent, { kind: "custom_message" }> {
  const text = stripAnsi(textOf(content));
  const images = imagesOf(content);
  const event: Extract<AgentStreamEvent, { kind: "custom_message" }> = {
    kind: "custom_message",
    customType,
    ...(text ? { text } : {}),
    ...(images ? { images } : {}),
  };
  if (details !== undefined && JSON.stringify(details) !== undefined) {
    const trimmed = trimJson(details);
    event.details = trimmed.value;
    if (trimmed.cuts) event.detailsCut = trimmed.cuts;
  }
  return event;
}
