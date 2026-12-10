/**
 * The lines a pack's prerequisites show under its packages (`prerequisite-line.ts`): the state, the
 * spinner while installing, and for a failure the command to run by hand with a copy button and
 * "Try again" (a sync, disabled while one runs).
 */

import { Copy } from "lucide-react";
import type { PrerequisiteState } from "@av-pi-studio/protocol";
import { Button, Icon, Spinner } from "@av-pi-studio/ui-library";
import { getHost } from "../../host/install.js";
import { prerequisiteLine } from "./prerequisite-line.js";
import styles from "./ExtensionsPanel.module.css";

async function copyCommand(command: string) {
  try {
    await getHost().clipboard.writeText(command);
  } catch {
    await getHost().dialogs.alert("Failed to copy to clipboard.");
  }
}

interface PrerequisiteRowsProps {
  prerequisites: readonly PrerequisiteState[];
  /** A sync runs, or another request does: "Try again" waits. */
  disabled: boolean;
  /** "Try again" is a running sync of this panel. */
  retrying: boolean;
  onRetry: () => void;
}

export function PrerequisiteRows({
  prerequisites,
  disabled,
  retrying,
  onRetry,
}: PrerequisiteRowsProps) {
  return (
    <>
      {prerequisites.map((p) => {
        const line = prerequisiteLine(p);
        return (
          <div key={p.id} className={styles.prerequisite} data-state={p.state}>
            <div className={styles.prerequisiteMain}>
              <span className={styles.prerequisiteText} title={line.text}>
                {line.busy && <Spinner size="xs" />} {line.text}
              </span>
              {line.retry && (
                <Button
                  size="xs"
                  variant="outline"
                  loading={retrying}
                  disabled={disabled}
                  onClick={onRetry}
                >
                  Try again
                </Button>
              )}
            </div>
            {line.next !== undefined && <p className={styles.meta}>{line.next}</p>}
            {line.command !== undefined && (
              <div className={styles.prerequisiteCommand}>
                <code className={styles.prerequisiteCode}>{line.command}</code>
                <Button
                  size="xs"
                  variant="ghost"
                  aria-label="Copy command"
                  onClick={() => void copyCommand(line.command!)}
                >
                  <Icon icon={Copy} size="xs" />
                </Button>
              </div>
            )}
          </div>
        );
      })}
    </>
  );
}
