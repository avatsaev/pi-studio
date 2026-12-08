/**
 * ModelsPanel — Settings → Models: the ordered list of favourite models. Reorder by dragging a
 * row (native HTML drag, as the session list does), with the Up/Down buttons, or with Alt+↑/↓ on
 * a focused row; × removes a model; `+ Add a model` opens a searchable list of the daemon's
 * models. The order here is the order of the menu's Favourites section and of the Alt+] / Alt+[
 * shortcut. Client-only (the list lives in the device's storage), so the category is always
 * available.
 *
 * A favourite the daemon does not list now stays stored and renders dimmed, labelled "Not
 * available on this daemon". When no daemon catalogue is at hand (not connected, or the list
 * failed to load) availability is unknown: every row renders as available and a note says so, and
 * Add is disabled because there is nothing to pick from.
 */

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { ChevronDown, ChevronUp, GripVertical, Plus, X } from "lucide-react";
import { clsx } from "clsx";
import { Button, EmptyState, IconButton, filterOptions } from "@av-pi-studio/ui-library";
import { useProviderModels } from "../../hooks/use-provider-models.js";
import { useModelFavouritesStore } from "../../stores/model-favourites-store.js";
import { addOptions, favouriteRows, stepIndex } from "./models-panel-view.js";
import styles from "./ModelsPanel.module.css";

/** Where focus goes after a reorder, so the keyboard user can keep stepping the same row. */
type FocusTarget = "row" | "up" | "down";

export function ModelsPanel() {
  const favourites = useModelFavouritesStore((s) => s.favourites);
  const toggle = useModelFavouritesStore((s) => s.toggle);
  const move = useModelFavouritesStore((s) => s.move);
  const remove = useModelFavouritesStore((s) => s.remove);
  const { data: catalogue } = useProviderModels("pi", undefined);

  const [dragKey, setDragKey] = useState<string | null>(null);
  const [overKey, setOverKey] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [query, setQuery] = useState("");
  const rowRefs = useRef(new Map<string, HTMLLIElement>());
  const pendingFocus = useRef<{ key: string; target: FocusTarget } | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const rows = favouriteRows(favourites, catalogue);
  const options = useMemo(
    () => (catalogue ? addOptions(catalogue, favourites) : []),
    [catalogue, favourites],
  );
  const shown = filterOptions(options, query);

  // The reorder re-renders the rows; put focus back on the row (or the button) that was in use.
  useEffect(() => {
    const pending = pendingFocus.current;
    pendingFocus.current = null;
    const row = pending ? rowRefs.current.get(pending.key) : undefined;
    if (!pending || !row) return;
    const button =
      pending.target === "row"
        ? null
        : row.querySelector<HTMLButtonElement>(`[data-action="${pending.target}"]`);
    (button && !button.disabled ? button : row).focus();
  }, [favourites]);

  useEffect(() => {
    if (adding) searchRef.current?.focus();
  }, [adding]);

  function reorder(index: number, to: number, target: FocusTarget) {
    pendingFocus.current = { key: rows[index]!.key, target };
    move(index, to);
  }

  function handleRowKeyDown(e: ReactKeyboardEvent, index: number) {
    if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
    e.preventDefault();
    const to = stepIndex(index, e.key === "ArrowUp" ? -1 : 1, rows.length);
    if (to !== null) reorder(index, to, "row");
  }

  function handleDragStart(e: DragEvent, key: string) {
    e.dataTransfer.setData("text/plain", key);
    e.dataTransfer.effectAllowed = "move";
    setDragKey(key);
  }

  function handleDragOver(e: DragEvent, key: string) {
    if (dragKey === null) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    if (overKey !== key) setOverKey(key);
  }

  function handleDrop(e: DragEvent, key: string) {
    if (dragKey === null) return;
    e.preventDefault();
    const from = rows.findIndex((r) => r.key === dragKey);
    const to = rows.findIndex((r) => r.key === key);
    if (from >= 0 && to >= 0) move(from, to);
    endDrag();
  }

  function endDrag() {
    setDragKey(null);
    setOverKey(null);
  }

  function closeAdd() {
    setAdding(false);
    setQuery("");
  }

  const dragIndex = rows.findIndex((r) => r.key === dragKey);

  return (
    <div className={styles.panel}>
      <p className={styles.intro}>
        Favourite models come first in the model menu, in this order. Alt+] and Alt+[ switch between
        them.
      </p>

      {catalogue === undefined && (
        <p className={styles.note}>
          No model list from a daemon is available, so these models are not checked against it.
        </p>
      )}

      {rows.length === 0 ? (
        <EmptyState>
          No favourite models yet. Star one in the model menu, or add one here.
        </EmptyState>
      ) : (
        <ul className={styles.list} aria-label="Favourite models">
          {rows.map((row, index) => {
            const dropping = overKey === row.key && dragKey !== null && dragKey !== row.key;
            return (
              <li
                key={row.key}
                ref={(el) => {
                  if (el) rowRefs.current.set(row.key, el);
                  else rowRefs.current.delete(row.key);
                }}
                className={clsx(
                  styles.row,
                  !row.available && styles.unavailable,
                  dragKey === row.key && styles.dragging,
                  dropping && (dragIndex < index ? styles.dropAfter : styles.dropBefore),
                )}
                tabIndex={0}
                draggable
                title="Drag to reorder, or press Alt+↑ / Alt+↓"
                onKeyDown={(e) => handleRowKeyDown(e, index)}
                onDragStart={(e) => handleDragStart(e, row.key)}
                onDragOver={(e) => handleDragOver(e, row.key)}
                onDrop={(e) => handleDrop(e, row.key)}
                onDragEnd={endDrag}
              >
                <span className={styles.handle} aria-hidden="true">
                  <GripVertical size={14} />
                </span>
                <span className={styles.main}>
                  <span className={styles.label}>{row.label}</span>
                  <span className={styles.detail}>{row.detail}</span>
                  {!row.available && (
                    <span className={styles.unavailableNote}>Not available on this daemon</span>
                  )}
                </span>
                <IconButton
                  data-action="up"
                  aria-label={`Move ${row.label} up`}
                  disabled={index === 0}
                  onClick={() => reorder(index, index - 1, "up")}
                >
                  <ChevronUp size={14} aria-hidden="true" />
                </IconButton>
                <IconButton
                  data-action="down"
                  aria-label={`Move ${row.label} down`}
                  disabled={index === rows.length - 1}
                  onClick={() => reorder(index, index + 1, "down")}
                >
                  <ChevronDown size={14} aria-hidden="true" />
                </IconButton>
                <IconButton
                  aria-label={`Remove ${row.label} from favourites`}
                  onClick={() => remove(row.model)}
                >
                  <X size={14} aria-hidden="true" />
                </IconButton>
              </li>
            );
          })}
        </ul>
      )}

      {adding ? (
        <div className={styles.picker}>
          <input
            ref={searchRef}
            className={styles.search}
            placeholder="Search models…"
            aria-label="Search models"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.stopPropagation();
                closeAdd();
              }
            }}
          />
          <div className={styles.options}>
            {shown.length === 0 && (
              <div className={styles.empty}>
                {options.length === 0
                  ? "Every available model is already a favourite"
                  : "No models found"}
              </div>
            )}
            {shown.map((opt) => (
              <button
                key={opt.description}
                type="button"
                className={styles.option}
                onClick={() => {
                  toggle({ provider: opt.group ?? "", modelId: opt.value });
                  closeAdd();
                }}
              >
                <span className={styles.label}>{opt.label}</span>
                <span className={styles.detail}>{opt.description}</span>
              </button>
            ))}
          </div>
          <div>
            <Button size="sm" variant="ghost" onClick={closeAdd}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <div>
          <Button
            size="sm"
            variant="outline"
            leftIcon={<Plus size={14} aria-hidden="true" />}
            disabled={catalogue === undefined}
            title={catalogue === undefined ? "Needs a connected daemon's model list" : undefined}
            onClick={() => setAdding(true)}
          >
            Add a model
          </Button>
        </div>
      )}
    </div>
  );
}
