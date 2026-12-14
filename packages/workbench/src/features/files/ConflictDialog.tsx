/**
 * ConflictDialog — "N items already exist in <dir>" with Replace / Skip / Cancel, asked once before
 * a move that would overwrite (`explorer-actions.ts` → `stores/conflict-store.ts`). Closing the
 * dialog any other way (Escape, the X) is Cancel. Mounted once inside `FileExplorer`.
 */

import { Button, Dialog } from "@av-pi-studio/ui-library";
import { conflictMessage, useConflictStore } from "../../stores/conflict-store.js";
import styles from "./ConflictDialog.module.css";

export function ConflictDialog() {
  const request = useConflictStore((s) => s.request);
  const resolve = useConflictStore((s) => s.resolve);
  if (!request) return null;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) resolve("cancel");
      }}
      title="Items already exist"
      width={420}
      footer={
        <>
          <Button variant="ghost" onClick={() => resolve("cancel")}>
            Cancel
          </Button>
          <Button variant="ghost" onClick={() => resolve("skip")}>
            Skip
          </Button>
          <Button onClick={() => resolve("replace")}>Replace</Button>
        </>
      }
    >
      <p className={styles.message}>{conflictMessage(request)}</p>
    </Dialog>
  );
}
