/**
 * Renders a finalized `language-svg` fenced block (`markdown.tsx`'s `CodeRenderer`) as a themed
 * image with a Source toggle. The agent's SVG never enters the DOM as markup: it is loaded as an
 * `<img>` from a `data:` URL (the browser's static image mode), and `prepareSvgImage` substitutes
 * the page's resolved theme colours before encoding because an image cannot inherit page CSS. The
 * source is re-prepared when the source text or the resolved theme changes.
 */

import { useResolvedTheme } from "@av-pi-studio/ui-library";
import { useMemo, useState, type ReactNode } from "react";
import styles from "./markdown.module.css";
import { prepareSvgImage, readSvgThemeColors, type PreparedSvg } from "./svg-image.js";

export interface SvgBlockProps {
  /** The fenced block's source text. */
  code: string;
  /** The ordinary highlighted code block for `xml` source (the markdown renderer's `CodeBlock`). */
  renderSource: (code: string) => ReactNode;
}

const TOO_LARGE_MESSAGE = "SVG too large to preview";
const NOT_SVG_MESSAGE = "Not an SVG image";
const RENDER_FAILED_MESSAGE = "Could not render SVG";

export function SvgBlock({ code, renderSource }: SvgBlockProps) {
  const theme = useResolvedTheme();
  const [showSource, setShowSource] = useState(false);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  // `theme` is the memo key only: ThemeBoundary notifies subscribers and then writes the new CSS
  // variables to <html> in the same tick (`controller.apply()`), before React flushes the re-render,
  // so the read below sees the new theme.
  const prepared = useMemo<PreparedSvg>(
    () => prepareSvgImage(code, readSvgThemeColors()),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `theme` re-runs the colour read
    [code, theme],
  );

  if (!prepared.ok) {
    return (
      <div className={styles.svgError}>
        <p className={styles.svgMessage}>
          {prepared.error === "too_large" ? TOO_LARGE_MESSAGE : NOT_SVG_MESSAGE}
        </p>
        {renderSource(code)}
      </div>
    );
  }

  if (failedSrc === prepared.src) {
    return (
      <div className={styles.svgError}>
        <p className={styles.svgMessage}>{RENDER_FAILED_MESSAGE}</p>
        {renderSource(code)}
      </div>
    );
  }

  return (
    <figure className={styles.svg}>
      <div className={styles.svgBar}>
        <button
          type="button"
          className={styles.svgToggle}
          aria-pressed={showSource}
          onClick={() => setShowSource((shown) => !shown)}
        >
          Source
        </button>
      </div>
      {showSource ? (
        renderSource(code)
      ) : (
        <img
          className={styles.svgImage}
          src={prepared.src}
          alt={prepared.alt}
          width={prepared.width}
          height={prepared.height}
          loading="lazy"
          onError={() => setFailedSrc(prepared.src)}
        />
      )}
    </figure>
  );
}
