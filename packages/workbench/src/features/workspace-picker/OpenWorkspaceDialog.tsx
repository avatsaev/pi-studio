/**
 * OpenWorkspaceDialog — directory browser for opening a new workspace (evolved from the POC
 * `#cwd-overlay`, chat.html ~line 328-336, 1122-1141; POC_TO_APP_PLAN_UI.md §4.7 follow-up:
 * toolbar "Open Workspace" button). Built on the generic `Dialog` primitive
 * (`components/primitives/Dialog.tsx`) — this file owns only the address input + Go/Up buttons +
 * directory list body. "Open" resolves the selected path to a session via `openWorkspace()` —
 * reusing the workspace's most recent existing session if one is already open there, else
 * creating a new one — then closes.
 *
 * The card keeps one size (fixed height, see the module CSS) so browsing never moves it; the
 * listing area is the only region that changes: previous rows stay (dimmed, with a spinner over
 * them) while the next folder loads, and bad paths show a message there (`picker-state.ts`).
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowUp, Folder, FolderPlus } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { Button, Dialog, DialogClose, Spinner, TextInput } from "@av-pi-studio/ui-library";
import { useConnectionStore } from "../../lib/connection/connection-store.js";
import { rpcKeys } from "../../lib/connection/rpc-keys.js";
import { useUiStore } from "../../stores/ui-store.js";
import { useTabStore } from "../../stores/tab-store.js";
import { normalizeCwd } from "../sessions/workspace-grouping.js";
import { useExplorer } from "../../hooks/use-explorer.js";
import { useHomeDir } from "../../hooks/use-home-dir.js";
import { openWorkspace } from "../sessions/open-workspace.js";
import { createEntry } from "../files/create-entry.js";
import {
  canCreateFolder,
  canOpen,
  joinPath,
  listingState,
  parentPath,
  stateDetail,
  stateMessage,
} from "./picker-state.js";
import { useDelayedFlag } from "./use-delayed-flag.js";
import styles from "./OpenWorkspaceDialog.module.css";

/** A load that finishes sooner than this shows no spinner. */
const SPINNER_DELAY_MS = 150;

export function OpenWorkspaceDialog() {
  const open = useUiStore((s) => s.cwdPickerOpen);
  const closeDialog = useUiStore((s) => s.closeCwdPicker);
  const activeWorkspaceCwd = useTabStore((s) => s.activeWorkspaceCwd);
  const uiCwd = useUiStore((s) => s.cwd);
  const client = useConnectionStore((s) => s.client);
  const homeDir = useHomeDir();

  const [path, setPathState] = useState("/");
  const [inputValue, setInputValue] = useState("/");
  /** Bumped on every navigation so the field re-syncs to the resolved path even when the
   *  requested path resolves to the folder already shown. */
  const [navSeq, setNavSeq] = useState(0);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [createError, setCreateError] = useState<string | null>(null);
  const [createBusy, setCreateBusy] = useState(false);
  const [wasOpen, setWasOpen] = useState(false);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const queryClient = useQueryClient();

  // Seed the picker once per closed -> open transition, at the workspace currently in view; falls
  // back to the `?cwd=` deep-link param / last-opened workspace (`ui-store.cwd`), then "~" (the
  // daemon expands it). Later changes of the active workspace, `uiCwd` or the client while the
  // dialog stays open must not reset the folder the user browsed to.
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      const seed = normalizeCwd(activeWorkspaceCwd || uiCwd || "~", homeDir);
      setPathState(seed);
      setInputValue(seed);
      setNavSeq((n) => n + 1);
      setCreating(false);
      setNewName("");
      setCreateError(null);
    }
  }

  const { data, isFetching, isPlaceholderData, error } = useExplorer(path, {
    enabled: open && Boolean(client),
    keepPrevious: true,
  });
  const directories = useMemo(
    () => (data?.entries ?? []).filter((e) => e.kind === "directory"),
    [data],
  );
  const state = listingState({
    isFetching,
    isPlaceholderData,
    data: data && { kind: data.kind, directories },
    error,
  });
  const message = stateMessage(state);
  const detail = stateDetail(state, error?.message);
  const loadingNext = state === "loading-next";
  const showSpinner = useDelayedFlag(loadingNext, SPINNER_DELAY_MS);
  /** The folder the daemon resolved for the current `path`; `null` until that load completes (or
   *  when it is a file / an error), while `data` may still be the previous folder's placeholder. */
  const settledPath = data && !isPlaceholderData && data.kind === "directory" ? data.path : null;

  // After each completed navigation the field shows the daemon's resolved path (`~` expanded,
  // symlinks followed). It is not touched while the user types, and on an error it keeps their text.
  useEffect(() => {
    if (settledPath !== null) setInputValue(settledPath);
  }, [settledPath, path, navSeq]);

  useEffect(() => {
    if (creating) scrollerRef.current?.scrollTo({ top: 0 });
  }, [creating]);

  function resetCreate() {
    setCreating(false);
    setNewName("");
    setCreateError(null);
  }

  /** Normalizes away a trailing slash so every join site can assume `path` never ends in "/" —
   *  otherwise typing (or `Go`-ing) e.g. "/tmp/" produces a doubled-slash child path
   *  ("/tmp//pi-move-test") the moment a subfolder is clicked. */
  function navigate(next: string) {
    if (!next) return;
    const normalized = next.length > 1 ? next.replace(/\/+$/, "") || "/" : next;
    setPathState(normalized);
    setInputValue(normalized);
    setNavSeq((n) => n + 1);
    resetCreate();
  }

  function handleUp() {
    navigate(parentPath(settledPath ?? normalizeCwd(path, homeDir)));
  }

  function handleGo() {
    navigate(inputValue.trim());
  }

  function handleEntryClick(name: string) {
    // The dimmed rows of a loading folder are not safe to navigate from.
    if (loadingNext || settledPath === null) return;
    navigate(joinPath(settledPath, name));
  }

  async function handleCreate() {
    const name = newName.trim();
    if (!name || !client || createBusy) return;
    setCreateBusy(true);
    setCreateError(null);
    try {
      const created = await createEntry(client, path, name, "directory");
      await queryClient.invalidateQueries({ queryKey: rpcKeys.explorer(path) });
      navigate(created); // also resets the draft state
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : "Failed to create folder");
    } finally {
      setCreateBusy(false);
    }
  }

  function handleOpen() {
    if (!canOpen(state)) return;
    openWorkspace(path, homeDir);
    closeDialog();
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => !next && closeDialog()}
      title="Open Workspace"
      width={640}
      className={styles.card}
      footer={
        <>
          <DialogClose asChild>
            <Button size="sm" variant="secondary">
              Cancel
            </Button>
          </DialogClose>
          <Button size="sm" disabled={!canOpen(state)} onClick={handleOpen}>
            Open this folder
          </Button>
        </>
      }
    >
      <div className={styles.pathRow}>
        <Button size="xs" variant="ghost" iconOnly title="Up" onClick={handleUp}>
          <ArrowUp size={13} />
        </Button>
        <TextInput
          className={styles.pathInput}
          value={inputValue}
          onChange={(e) => setInputValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              handleGo();
            }
          }}
        />
        <Button size="xs" onClick={handleGo}>
          Go
        </Button>
        <Button
          size="xs"
          variant="ghost"
          iconOnly
          title="New folder"
          disabled={!client || !canCreateFolder(state) || creating}
          onClick={() => {
            setCreating(true);
            setNewName("");
            setCreateError(null);
          }}
        >
          <FolderPlus size={13} />
        </Button>
      </div>
      <div className={styles.listing}>
        <div className={styles.scroller} aria-busy={loadingNext}>
          {creating && (
            <div className={styles.createBlock}>
              <div className={styles.createRow}>
                <Folder size={14} />
                <TextInput
                  className={styles.createInput}
                  autoFocus
                  placeholder="New folder name"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void handleCreate();
                    } else if (e.key === "Escape") {
                      e.preventDefault();
                      e.stopPropagation();
                      resetCreate();
                    }
                  }}
                />
                <Button
                  size="xs"
                  loading={createBusy}
                  disabled={!newName.trim() || createBusy}
                  onClick={() => void handleCreate()}
                >
                  Create
                </Button>
                <Button size="xs" variant="secondary" onClick={resetCreate}>
                  Cancel
                </Button>
              </div>
              {createError && <div className={styles.createError}>{createError}</div>}
            </div>
          )}
          {state === "loading-first" ? (
            <div className={styles.message}>
              <Spinner />
            </div>
          ) : message ? (
            <div className={styles.message}>
              <div>{message}</div>
              {detail && <div className={styles.detail}>{detail}</div>}
            </div>
          ) : (
            <div
              className={
                showSpinner ? styles.rowsDimmed : loadingNext ? styles.rowsInert : undefined
              }
            >
              {directories.map((entry) => (
                <div
                  key={entry.name}
                  className={styles.item}
                  onClick={() => handleEntryClick(entry.name)}
                >
                  <Folder size={14} />
                  <span className={styles.name}>{entry.name}</span>
                </div>
              ))}
            </div>
          )}
        </div>
        {showSpinner && (
          <div className={styles.overlay}>
            <Spinner />
          </div>
        )}
      </div>
    </Dialog>
  );
}
