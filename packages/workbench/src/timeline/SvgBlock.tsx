/**
 * Renders a `language-svg` fenced block (`markdown.tsx`) as a themed image with a Source toggle:
 * `SvgBlock` for a finished block, `StreamingSvgBlock` for one the model is still writing. The
 * agent's SVG never enters the DOM as markup: it is loaded as an `<img>` from a `data:` URL (the
 * browser's image mode: no script, no external loads), and `prepareSvgImage` substitutes the page's
 * resolved theme colours before encoding because an image cannot inherit page CSS. The source is
 * re-prepared when the source text or the resolved theme changes.
 */

import { useResolvedTheme } from "@av-pi-studio/ui-library";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CodeFrame } from "./CopyButton.js";
import styles from "./markdown.module.css";
import {
  prepareSvgImage,
  readSvgThemeColors,
  type PreparedSvg,
  type SvgImage,
} from "./svg-image.js";
import { completePartialSvg, SVG_FRAME_INTERVAL_MS, type PartialSvg } from "./svg-partial.js";

export interface SvgBlockProps {
  /** The fenced block's source text. */
  code: string;
  /** The code block shown for the Source toggle and when there is no image to show. */
  renderSource: (code: string) => ReactNode;
}

const SVG_LABEL = "svg";
const TOO_LARGE_MESSAGE = "SVG too large to preview";
const NOT_SVG_MESSAGE = "Not an SVG image";
const RENDER_FAILED_MESSAGE = "Could not render SVG";

function usePreparedSvg(source: string): PreparedSvg {
  const theme = useResolvedTheme();
  // `theme` is the memo key only: ThemeBoundary notifies subscribers and then writes the new CSS
  // variables to <html> in the same tick (`controller.apply()`), before React flushes the re-render,
  // so the read below sees the new theme.
  return useMemo<PreparedSvg>(
    () => prepareSvgImage(source, readSvgThemeColors()),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `theme` re-runs the colour read
    [source, theme],
  );
}

interface SvgFigureProps extends SvgBlockProps {
  image: SvgImage;
  /** The browser refused the image. */
  onError?: () => void;
}

function SvgFigure({ image, code, renderSource, onError }: SvgFigureProps) {
  const [showSource, setShowSource] = useState(false);
  return (
    <CodeFrame
      language={SVG_LABEL}
      text={code}
      className={styles.codeFrame}
      actions={
        <button
          type="button"
          className={styles.svgToggle}
          aria-pressed={showSource}
          onClick={() => setShowSource((shown) => !shown)}
        >
          Source
        </button>
      }
    >
      {showSource ? (
        renderSource(code)
      ) : (
        <figure className={styles.svg}>
          <img
            className={styles.svgImage}
            src={image.src}
            alt={image.alt}
            width={image.width}
            height={image.height}
            decoding="sync"
            onError={onError}
          />
        </figure>
      )}
    </CodeFrame>
  );
}

/** A block with no image to show: the reason, then the source. */
function SvgFailure({ message, code, renderSource }: SvgBlockProps & { message: string }) {
  return (
    <CodeFrame language={SVG_LABEL} text={code} className={styles.codeFrame}>
      <p className={styles.svgMessage}>{message}</p>
      {renderSource(code)}
    </CodeFrame>
  );
}

export function SvgBlock({ code, renderSource }: SvgBlockProps) {
  // A block cut short (the turn was stopped or failed inside it) keeps the drawing it had: the
  // completion of a whole SVG is the SVG itself.
  const drawable = useMemo(() => completePartialSvg(code)?.svg ?? code, [code]);
  const prepared = usePreparedSvg(drawable);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  if (!prepared.ok) {
    return (
      <SvgFailure
        message={prepared.error === "too_large" ? TOO_LARGE_MESSAGE : NOT_SVG_MESSAGE}
        code={code}
        renderSource={renderSource}
      />
    );
  }

  if (failedSrc === prepared.src) {
    return <SvgFailure message={RENDER_FAILED_MESSAGE} code={code} renderSource={renderSource} />;
  }

  return (
    <SvgFigure
      image={prepared}
      code={code}
      renderSource={renderSource}
      onError={() => setFailedSrc(prepared.src)}
    />
  );
}

/**
 * The drawable part of a growing source (`completePartialSvg`), advanced at most once per
 * `SVG_FRAME_INTERVAL_MS` and only when there is more to draw. Each frame fades in the elements
 * that the frame before it did not have, unless the reader asked for reduced motion.
 */
function usePartialSvg(code: string): PartialSvg | undefined {
  const [frame, setFrame] = useState<PartialSvg>();
  const shown = useRef<PartialSvg | undefined>(undefined);
  const nextAt = useRef(0);

  useEffect(() => {
    const advance = (): void => {
      const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const next = completePartialSvg(code, reducedMotion ? undefined : (shown.current?.end ?? 0));
      if (!next || next.end === shown.current?.end) return;
      shown.current = next;
      nextAt.current = performance.now() + SVG_FRAME_INTERVAL_MS;
      setFrame(next);
    };
    const wait = nextAt.current - performance.now();
    if (wait <= 0) {
      advance();
      return;
    }
    const timer = window.setTimeout(advance, wait);
    return () => window.clearTimeout(timer);
  }, [code]);

  return frame;
}

/**
 * The newest image the browser accepted. A frame is loaded off-screen first, so one the browser
 * refuses (SVG that is malformed beyond an unfinished tail) leaves the last good frame up.
 */
function useLastLoaded(prepared: PreparedSvg): SvgImage | undefined {
  const [loaded, setLoaded] = useState<SvgImage>();

  useEffect(() => {
    if (!prepared.ok) return;
    const probe = new Image();
    const onLoad = (): void => setLoaded(prepared);
    probe.addEventListener("load", onLoad);
    probe.src = prepared.src;
    return () => probe.removeEventListener("load", onLoad);
  }, [prepared]);

  return loaded;
}

/**
 * A block the model is still writing: the image of what has arrived so far, growing as elements
 * complete. Until there is a first frame (the root tag has not arrived, or the text is not SVG) it
 * shows the source, as any other streaming code block does.
 */
export function StreamingSvgBlock({ code, renderSource }: SvgBlockProps) {
  const frame = usePartialSvg(code);
  const image = useLastLoaded(usePreparedSvg(frame?.svg ?? ""));
  if (!image) {
    return (
      <CodeFrame language={SVG_LABEL} text={code} className={styles.codeFrame}>
        {renderSource(code)}
      </CodeFrame>
    );
  }
  return <SvgFigure image={image} code={code} renderSource={renderSource} />;
}
