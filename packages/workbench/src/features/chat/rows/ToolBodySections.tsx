/**
 * The labelled sections of a tool's expanded body (`toolBody`): shared by `ToolCard` and the
 * questionnaire's answered group, whose "Arguments & raw output" is this same body.
 */

import { DiffView } from "../../files/DiffView.js";
import type { ToolBodySection } from "../../../timeline/tool-mapping.js";
import { CopyArgumentsButton, ToolArguments } from "./ToolArguments.js";
import styles from "./rows.module.css";

export function ToolBodySections({
  sections,
  onOpenImage,
}: {
  sections: readonly ToolBodySection[];
  onOpenImage: (src: string) => void;
}) {
  return (
    <>
      {sections.map((section, i) => (
        <section key={i} className={styles.toolSection}>
          <div className={styles.toolSectionLabel}>
            <span>{section.label}</span>
            {section.kind === "arguments" && <CopyArgumentsButton arguments={section.arguments} />}
          </div>
          {section.kind === "diff" ? (
            <DiffView patch={section.patch} />
          ) : section.kind === "code" ? (
            <pre className={styles.toolCode}>{section.text}</pre>
          ) : section.kind === "arguments" ? (
            <ToolArguments arguments={section.arguments} cuts={section.cuts} />
          ) : (
            <div className={styles.toolImages}>
              {section.images.map((img, j) => {
                const src = `data:${img.mimeType ?? "image/png"};base64,${img.data ?? ""}`;
                return (
                  <img
                    key={j}
                    className={styles.toolImage}
                    src={src}
                    alt=""
                    role="button"
                    tabIndex={0}
                    onClick={() => onOpenImage(src)}
                    onKeyDown={(ev) => {
                      if (ev.key === "Enter" || ev.key === " ") onOpenImage(src);
                    }}
                  />
                );
              })}
              {section.omitted > 0 && (
                <span className={styles.toolImagesOmitted}>+{section.omitted} not shown</span>
              )}
            </div>
          )}
        </section>
      ))}
    </>
  );
}
