/** A GFM table with a right-aligned bar above it offering Copy as Markdown / Copy as CSV. */

import type { ComponentPropsWithoutRef } from "react";
import { CopyButton } from "./CopyButton.js";
import { tableToCsv, tableToMarkdown, type TableHastNode } from "./table-copy.js";
import styles from "./TableBlock.module.css";

type TableBlockProps = ComponentPropsWithoutRef<"table"> & { node?: TableHastNode };

export function TableBlock({ node, children, ...rest }: TableBlockProps) {
  return (
    <div className={styles.block}>
      {node ? (
        <div className={styles.bar}>
          <CopyButton
            getText={() => tableToMarkdown(node)}
            label="Copy as Markdown"
            ariaLabel="Copy table as Markdown"
            variant="bordered"
          />
          <CopyButton
            getText={() => tableToCsv(node)}
            label="Copy as CSV"
            ariaLabel="Copy table as CSV"
            variant="bordered"
          />
        </div>
      ) : null}
      <div className={styles.scroll}>
        <table {...rest}>{children}</table>
      </div>
    </div>
  );
}
