/**
 * ToolArguments — renders `argumentsLayout`'s field list for a `tool` call (swe/features/
 * extension-tool-calls.md § Arguments field list), plus the "Copy as JSON" action that sits at the
 * ARGUMENTS label's right. All values are React text nodes, never HTML. Every layout decision lives
 * in `timeline/tool-arguments.ts`; this file holds only the local "show all" state.
 */

import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { getHost } from "../../../host/install.js";
import {
  argumentsJson,
  argumentsLayout,
  ARG_ITEM_LIMIT,
  ARG_LINE_LIMIT,
  type ArgField,
  type ArgValue,
} from "../../../timeline/tool-arguments.js";
import type { ArgumentsCut } from "@av-pi-studio/protocol";
import styles from "./ToolArguments.module.css";

export interface ToolArgumentsProps {
  arguments: unknown;
  cuts: readonly ArgumentsCut[] | undefined;
}

export interface CopyArgumentsButtonProps {
  arguments: unknown;
}

/** "Copy as JSON": the arguments as received, pretty-printed, through the host's clipboard. */
export function CopyArgumentsButton({ arguments: args }: CopyArgumentsButtonProps) {
  const [copied, setCopied] = useState(false);
  async function copy(event: React.MouseEvent<HTMLButtonElement>) {
    event.stopPropagation();
    try {
      await getHost().clipboard.writeText(argumentsJson(args));
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      await getHost().dialogs.alert("Failed to copy to clipboard.");
    }
  }
  return (
    <button type="button" className={styles.copy} onClick={copy}>
      {copied ? <Check size={10} /> : <Copy size={10} />}
      {copied ? "Copied" : "Copy as JSON"}
    </button>
  );
}

function Notes({ notes }: { notes: readonly string[] }) {
  return (
    <>
      {notes.map((note) => (
        <span key={note} className={styles.note}>
          {note}
        </span>
      ))}
    </>
  );
}

function ValueView({ value }: { value: ArgValue }) {
  const [expanded, setExpanded] = useState(false);
  switch (value.kind) {
    case "text":
      return (
        <span className={styles.valueLine}>
          <span className={styles.text} title={value.text}>
            {value.text}
          </span>
          <Notes notes={value.notes} />
        </span>
      );
    case "block": {
      const shown = expanded ? value.lines : value.lines.slice(0, ARG_LINE_LIMIT);
      return (
        <div className={styles.blockWrap}>
          <pre className={styles.block}>{shown.join("\n")}</pre>
          {!expanded && value.lines.length > ARG_LINE_LIMIT && (
            <button type="button" className={styles.more} onClick={() => setExpanded(true)}>
              Show all ({value.lines.length} lines)
            </button>
          )}
          <Notes notes={value.notes} />
        </div>
      );
    }
    case "scalar":
      return (
        <span className={styles.valueLine}>
          <span className={styles.scalar}>{value.text}</span>
          <Notes notes={value.notes} />
        </span>
      );
    case "null":
      return (
        <span className={styles.valueLine}>
          <span className={styles.muted}>null</span>
          <Notes notes={value.notes} />
        </span>
      );
    case "empty":
      return (
        <span className={styles.valueLine}>
          <span className={styles.muted}>{value.text}</span>
          <Notes notes={value.notes} />
        </span>
      );
    case "list": {
      const shown = expanded ? value.items : value.items.slice(0, ARG_ITEM_LIMIT);
      const more = value.items.length - shown.length;
      return (
        <span className={styles.valueLine}>
          <span className={styles.text}>{shown.join(", ")}</span>
          {more > 0 && (
            <button type="button" className={styles.more} onClick={() => setExpanded(true)}>
              and {more} more
            </button>
          )}
          <Notes notes={value.notes} />
        </span>
      );
    }
    case "compact":
      return (
        <span className={styles.valueLine}>
          <code className={styles.text} title={value.full}>
            {value.text}
          </code>
          <Notes notes={value.notes} />
        </span>
      );
    case "group":
      return (
        <div className={styles.groupWrap}>
          <FieldList fields={value.fields} nested />
          <Notes notes={value.notes} />
        </div>
      );
  }
}

function FieldList({ fields, nested = false }: { fields: readonly ArgField[]; nested?: boolean }) {
  return (
    <div className={nested ? styles.nestedList : styles.list}>
      {fields.map((field, i) => (
        <div key={`${field.name ?? ""}:${i}`} className={styles.field}>
          {field.name !== null && <span className={styles.name}>{field.name}</span>}
          <ValueView value={field.value} />
        </div>
      ))}
    </div>
  );
}

export function ToolArguments({ arguments: args, cuts }: ToolArgumentsProps) {
  const layout = argumentsLayout(args, cuts);
  if (!layout) return null;
  return (
    <div className={styles.root}>
      <FieldList fields={layout.fields} />
      <Notes notes={layout.notes} />
    </div>
  );
}
