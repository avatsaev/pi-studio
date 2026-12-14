/**
 * The explorer's "N items already exist" prompt. `explorer-actions.ts` awaits `askConflict`; the
 * mounted `ConflictDialog` shows the pending request and settles it with the user's choice. One
 * request at a time (batches are single-flight); a new request cancels a stale pending one.
 */

import { create } from "zustand";

export type ConflictChoice = "replace" | "skip" | "cancel";

export interface ConflictRequest {
  /** How many destinations already exist. */
  count: number;
  /** Name of the destination folder. */
  dirName: string;
}

interface ConflictStoreState {
  request: ConflictRequest | null;
  /** Show the prompt; resolves with the user's choice. */
  ask(request: ConflictRequest): Promise<ConflictChoice>;
  /** Settle the pending prompt and close it. */
  resolve(choice: ConflictChoice): void;
}

let settle: ((choice: ConflictChoice) => void) | null = null;

export const useConflictStore = create<ConflictStoreState>()((set) => ({
  request: null,
  ask: (request) => {
    settle?.("cancel");
    return new Promise<ConflictChoice>((resolve) => {
      settle = resolve;
      set({ request });
    });
  },
  resolve: (choice) => {
    const done = settle;
    settle = null;
    set({ request: null });
    done?.(choice);
  },
}));

/** Wording of the prompt: "3 items already exist in src". */
export function conflictMessage(request: ConflictRequest): string {
  const { count, dirName } = request;
  return `${count} ${count === 1 ? "item already exists" : "items already exist"} in ${dirName}`;
}
