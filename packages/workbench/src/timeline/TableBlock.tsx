/**
 * A GFM table with one copy icon above its right edge: a small menu offering Copy as Markdown and
 * Copy as CSV. The icon is dimmed until the pointer or focus is in the table; on touch it stays
 * dimmed. The same icon button as every other copy control (`CopyButton.tsx`).
 */

import { IconButton, MenuContent, MenuItem } from "@av-pi-studio/ui-library";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import type { ComponentPropsWithoutRef } from "react";
import { CopyStateIcon, copyStateClass, useCopyState } from "./CopyButton.js";
import { tableToCsv, tableToMarkdown, type TableHastNode } from "./table-copy.js";
import styles from "./TableBlock.module.css";

type TableBlockProps = ComponentPropsWithoutRef<"table"> & { node?: TableHastNode };

function TableCopyMenu({ node }: { node: TableHastNode }) {
  const { state, copy } = useCopyState();
  const label = state === "copied" ? "Copied" : state === "failed" ? "Copy failed" : "Copy table";
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <IconButton
          className={copyStateClass(state)}
          title={label}
          aria-label={label}
          hoverBase="var(--pi-color-surface2)"
        >
          <CopyStateIcon state={state} />
        </IconButton>
      </DropdownMenu.Trigger>
      <MenuContent align="end" minWidth={160} sideOffset={4}>
        <MenuItem onSelect={() => void copy(() => tableToMarkdown(node))}>
          Copy as Markdown
        </MenuItem>
        <MenuItem onSelect={() => void copy(() => tableToCsv(node))}>Copy as CSV</MenuItem>
      </MenuContent>
    </DropdownMenu.Root>
  );
}

export function TableBlock({ node, children, ...rest }: TableBlockProps) {
  return (
    <div className={styles.block}>
      {node ? (
        <div className={styles.bar}>
          <TableCopyMenu node={node} />
        </div>
      ) : null}
      <div className={styles.scroll}>
        <table {...rest}>{children}</table>
      </div>
    </div>
  );
}
