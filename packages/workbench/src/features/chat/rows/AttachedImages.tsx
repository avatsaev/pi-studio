/**
 * Images attached to a message row (`UserRow`, `CustomMessageRow`): thumbnails of up to 200×150
 * that open full-size in a `Dialog` on click, Enter or Space. Renders nothing without images.
 */

import { useState } from "react";
import { Dialog } from "@av-pi-studio/ui-library";
import styles from "./rows.module.css";

export interface AttachedImagesProps {
  images: ReadonlyArray<{ mimeType?: string; data?: string }> | undefined;
}

export function AttachedImages({ images }: AttachedImagesProps) {
  const [openedSrc, setOpenedSrc] = useState<string | null>(null);
  if (!images || images.length === 0) return null;
  return (
    <>
      <div className={styles.userImages}>
        {images.map((img, i) => {
          const src = `data:${img.mimeType ?? "image/png"};base64,${img.data ?? ""}`;
          return (
            <img
              key={i}
              className={styles.userImage}
              src={src}
              alt=""
              role="button"
              tabIndex={0}
              onClick={() => setOpenedSrc(src)}
              onKeyDown={(ev) => {
                if (ev.key === "Enter" || ev.key === " ") setOpenedSrc(src);
              }}
            />
          );
        })}
      </div>
      <Dialog
        open={openedSrc !== null}
        onOpenChange={(open) => {
          if (!open) setOpenedSrc(null);
        }}
        title="Image"
        width="auto"
        bare
        className={styles.imageDialog}
      >
        {openedSrc && <img className={styles.imageDialogPreview} src={openedSrc} alt="" />}
      </Dialog>
    </>
  );
}
