import { z } from "zod";

/**
 * `details.figure` of a completed `show_figure` tool call (swe/features/timeline-figures.md § The tool).
 * The daemon's built-in extension writes it; the workbench reads it. One shape in one place so the two are
 * checked against each other (P5).
 *
 * `.passthrough()` like every schema here. A `version` other than 1 is NOT rejected: the workbench decides
 * what to do with a shape it does not know and falls back to the ordinary tool card (P6).
 */
export const FIGURE_MIME_TYPES = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "image/svg+xml",
] as const;

export const figureSchema = z
  .object({
    version: z.number(),
    /** Absolute path of the saved copy of the image. */
    snapshot: z.string(),
    /** 64 hex characters, of the image's bytes. */
    sha256: z.string().regex(/^[0-9a-f]{64}$/i),
    mimeType: z.enum(FIGURE_MIME_TYPES),
    bytes: z.number(),
    /** Pixels; absent when the header could not be read. */
    width: z.number().optional(),
    height: z.number().optional(),
    title: z.string(),
    caption: z.string().optional(),
    /** Absolute path of the file the agent named. */
    source: z.string(),
    /** Absolute path of the current script, present only when it was a regular file at call time. */
    script: z.string().optional(),
    /** Absolute path of the saved copy of the script; absent when no copy was made (D10, P15). */
    scriptSnapshot: z.string().optional(),
    /** Absolute path of the current data file; linked, never copied (P16). */
    data: z.string().optional(),
  })
  .passthrough();

export type Figure = z.infer<typeof figureSchema>;

export const figureDetailsSchema = z.object({ figure: figureSchema }).passthrough();

export type FigureDetails = z.infer<typeof figureDetailsSchema>;
