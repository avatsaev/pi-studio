/**
 * ExtensionWidgets — string `setWidget` blocks of one placement (swe/features/extension-surfaces.md).
 * Lines render as plain text nodes (monospace, no wrapping, horizontal scroll); the cut at ten lines
 * is `widgetLineCut`. An empty widget renders nothing.
 */

import { useState } from "react";
import { useAgentUiWidgets } from "../agent-ui/agent-ui-store.js";
import { widgetLineCut } from "../agent-ui/surface-model.js";
import styles from "./ExtensionWidgets.module.css";

export interface ExtensionWidgetsProps {
  agentId: string | null;
  placement: "aboveEditor" | "belowEditor";
}

function WidgetBlock({ lines }: { lines: readonly string[] }) {
  const [expanded, setExpanded] = useState(false);
  const cut = widgetLineCut(lines, expanded);
  return (
    <div className={styles.block}>
      <pre className={styles.lines}>{cut.shown.join("\n")}</pre>
      {cut.hidden > 0 && (
        <button type="button" className={styles.toggle} onClick={() => setExpanded(true)}>
          Show {cut.hidden} more {cut.hidden === 1 ? "line" : "lines"}
        </button>
      )}
    </div>
  );
}

export function ExtensionWidgets({ agentId, placement }: ExtensionWidgetsProps) {
  const widgets = useAgentUiWidgets(agentId ?? "", placement);
  const visible = widgets.filter((w) => w.lines.length > 0);
  if (visible.length === 0) return null;
  return (
    <div className={styles.widgets}>
      {visible.map((w) => (
        <WidgetBlock key={w.surfaceKey} lines={w.lines} />
      ))}
    </div>
  );
}
