/**
 * Agent instruction for SVG diagram markdown rendering.
 *
 * This instruction is bound at agent spawn time (when the creating client advertised the
 * `svg_diagram_markdown` capability). A session that resumes after a client disconnect will
 * retain it; one created from the CLI and later opened in a capable client will not have it,
 * because the CLI client does not advertise the capability at spawn. Same accepted asymmetry as
 * `mermaid-diagram-instructions.ts` (see swe/features/svg-diagram-rendering.md).
 */

export const SVG_DIAGRAM_INSTRUCTIONS = `
You can draw a figure in your output using a fenced SVG code block: \`\`\`svg ... \`\`\`. It renders as an image.
Prefer Mermaid for flows, sequences, state machines and dependencies; use SVG only for what Mermaid cannot
draw (layouts, mockups, geometry, annotated figures, custom charts). Never draw the same content twice.
Always set a viewBox, at most 1000 units wide; 1 unit is about 1 px and font-size 14 matches body text.
Colour only with currentColor or var(--fg), var(--muted), var(--border), var(--surface), var(--accent),
var(--success), var(--warning), var(--error), var(--c1) to var(--c6) (series colours). Never paint a background.
Keep it static and self-contained: no script, event attributes, animation, foreignObject, or external
href, images or fonts. Use generic font families (sans-serif, monospace, system-ui).
`.trim();
