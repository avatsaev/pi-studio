/**
 * The row of a `show_figure` call (`swe/features/timeline-figures.md` § The figure row): title with
 * Open and Save, the snapshot as an `<img>` on the paper surface, the caption and the two link
 * groups. The image goes through the inline image cache as an immutable snapshot; its box is reserved
 * from the figure's size so the virtualised list does not jump when it arrives.
 */

import { useState } from "react";
import { ChartLine } from "lucide-react";
import type { Figure } from "@av-pi-studio/protocol";
import { Button, Icon, Spinner } from "@av-pi-studio/ui-library";
import { useInlineImage } from "../../hooks/use-inline-image.js";
import { useFileTransfer } from "../../hooks/use-file-transfer.js";
import { isAbortError } from "../../stores/transfer-activity-store.js";
import { resolveFileOpenTarget } from "../../timeline/file-open-target.js";
import { RowShell } from "../chat/rows/RowShell.js";
import { openFileTab, openTextTab } from "../files/open-file-tab.js";
import {
  figureAlt,
  figureFrame,
  figureImageView,
  figureLinkGroups,
  figureSaveName,
  type FigureLinkView,
} from "./figure-view.js";
import styles from "./FigureCard.module.css";

export interface FigureCardProps {
  figure: Figure;
  assetBase?: string | null;
  owningPaneId?: string | null;
  workspaceCwd?: string | null;
  /** Draw the rail connector below this row. `false` on the timeline's last row. */
  connector: boolean;
}

export function FigureCard({
  figure,
  assetBase = null,
  owningPaneId = null,
  workspaceCwd = null,
  connector,
}: FigureCardProps) {
  const { state, retry } = useInlineImage(figure.snapshot, { immutable: true });
  const { saveToDisk } = useFileTransfer();
  const [saveError, setSaveError] = useState<string | null>(null);
  const view = figureImageView(state, figure.snapshot);
  const frame = figureFrame(figure);
  const target = resolveFileOpenTarget(assetBase, owningPaneId, workspaceCwd);

  const openSnapshot = () => openFileTab(figure.snapshot, target.workspaceCwd, target.targetPaneId);
  const openLink = (link: FigureLinkView) => {
    // Both script links are text whatever the extension; data and source open as any file link does.
    if (link.label === "Script") {
      openTextTab(link.path, target.workspaceCwd, target.targetPaneId, link.tabLabel);
    } else {
      openFileTab(link.path, target.workspaceCwd, target.targetPaneId);
    }
  };
  const save = () => {
    setSaveError(null);
    saveToDisk(figure.snapshot, figureSaveName(figure)).catch((err: unknown) => {
      if (!isAbortError(err)) setSaveError(err instanceof Error ? err.message : "download failed");
    });
  };

  return (
    <RowShell
      disc={<Icon icon={ChartLine} size="xs" color="var(--pi-color-accentBright)" />}
      connector={connector}
    >
      <div className={styles.card}>
        <div className={styles.header}>
          <span className={styles.title} title={figure.title}>
            {figure.title}
          </span>
          <Button
            size="sm"
            variant="ghost"
            onClick={openSnapshot}
            disabled={view.kind === "failed"}
          >
            Open
          </Button>
          <Button size="sm" variant="ghost" onClick={save} disabled={view.kind === "failed"}>
            Save
          </Button>
        </div>
        <div className={styles.body}>
          <div
            className={styles.frame}
            style={{
              aspectRatio: frame.aspectRatio,
              maxWidth: frame.maxWidthPx === null ? undefined : `${frame.maxWidthPx}px`,
            }}
          >
            {view.kind === "ready" && (
              <img
                className={styles.image}
                src={view.objectUrl}
                alt={figureAlt(figure)}
                title={figure.snapshot}
                onClick={openSnapshot}
              />
            )}
            {view.kind === "loading" && (
              <span className={styles.placeholder}>
                <Spinner size="sm" />
              </span>
            )}
            {view.kind === "failed" && (
              <span className={styles.placeholder}>
                <span className={styles.failedText}>{view.message}</span>
                <code className={styles.failedPath} title={view.path}>
                  {view.path}
                </code>
                <Button size="sm" onClick={retry}>
                  Retry
                </Button>
              </span>
            )}
          </div>
          {figure.caption && <p className={styles.caption}>{figure.caption}</p>}
          {saveError && <p className={styles.error}>Download failed: {saveError}</p>}
          {figureLinkGroups(figure).map((group) => (
            <div key={group.heading} className={styles.links} title={group.tooltip}>
              <span className={styles.linksHeading}>{group.heading}</span>
              {group.links.map((link) => (
                <span key={`${link.label}:${link.path}`} className={styles.link}>
                  <span className={styles.linkLabel}>{link.label}</span>
                  <button
                    type="button"
                    className={styles.linkButton}
                    title={link.path}
                    onClick={() => openLink(link)}
                  >
                    {link.name}
                  </button>
                </span>
              ))}
            </div>
          ))}
        </div>
      </div>
    </RowShell>
  );
}
