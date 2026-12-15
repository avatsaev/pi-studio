/**
 * ModelMenu — model-selector trigger + anchored searchable picker (sprint-043; lives in the
 * composer's bottom toolbar). Renders a caller-supplied trigger element (`renderTrigger`, i.e.
 * `Composer.tsx`'s model-name + chevron button) that opens an anchored dropdown listing the
 * provider's models with a fuzzy search filter at the top, sectioned under one sticky header per
 * underlying LLM provider. The current model sorts first with a checkmark; every row renders
 * `label (id)` with the id in muted text, and `renderTrigger` gets that same name + id pair so
 * the closed trigger reads the same way the list does.
 *
 * Grouping is a shared mechanic, not a ModelMenu feature: `ui/option-groups.ts`'s `groupOptions`
 * sections any `ComboboxOption` list by its `group` field, and `MenuGroup` renders the header, so
 * any other picker built on the same primitives can group by whatever it likes. Here `group` is
 * the model's own provider (`"anthropic"`, `"openai"`, …) — the field that already had to travel
 * with every row for `setModel`. Headers render only once there are at least two of them: a
 * single-provider list is not clarified by one identical header above every row.
 *
 * Anchoring follows `TabStrip.tsx`'s `NewTabMenu` visible-trigger pattern (`DropdownMenu.Trigger
 * asChild` wrapping a real element), NOT `SessionContextMenu`'s invisible fixed-coordinate
 * trigger (that pattern is for right-click menus only). `align="end"` overrides `MenuContent`'s
 * `align="start"` default because this trigger sits at the RIGHT edge of the composer toolbar —
 * a start-aligned popup would hang off the panel's right side. Search reuses the pure
 * `filterOptions` helper (case-insensitive substring on label + id) instead of a bespoke filter;
 * a group whose every row is filtered out disappears with its header.
 *
 * Favourites (sprint-178): every row ends in a star toggle backed by `useModelFavouritesStore`.
 * Starred models that the daemon offers (and that survive the search) form a `Favourites` section
 * above the provider groups, in stored order; `orderMenuOptions` moves them out of the provider
 * groups so a model appears once. The Favourites header shows even with one provider, and the
 * provider headers then show too, so rows after it are not read as favourites. The star neither
 * picks nor closes (its click stops before the row's select). Radix's menu keyboard model keeps
 * focus on the rows (Tab is swallowed and arrows only act on a focused row), so the star is
 * mouse-first and keyboard users toggle the focused row with `F`.
 */

import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { useQueryClient } from "@tanstack/react-query";
import { Check, Star } from "lucide-react";
import {
  MenuContent,
  MenuGroup,
  Spinner,
  filterOptions,
  groupOptions,
  type ComboboxOption,
} from "@av-pi-studio/ui-library";
import { refreshProviderModels, useProviderModels } from "../../hooks/use-provider-models.js";
import { useConnectionStore } from "../../lib/connection/connection-store.js";
import {
  favouriteKey,
  orderMenuOptions,
  useModelFavouritesStore,
} from "../../stores/model-favourites-store.js";
import { sortCurrentFirst, dedupeByModelKey } from "./model-menu-sort.js";
import styles from "./ModelMenu.module.css";

const FAVOURITES_SECTION_LABEL = "Favourites";

function modelKey(option: ComboboxOption<string>): string {
  return favouriteKey({ provider: option.group ?? "", modelId: option.value });
}

interface ModelRowProps {
  option: ComboboxOption<string>;
  isCurrent: boolean;
  starred: boolean;
  onPick: (modelId: string, modelProvider?: string) => void;
  /** `viaKeyboard` asks the menu to put focus back on the row once it has moved sections. */
  onToggleStar: (option: ComboboxOption<string>, viaKeyboard: boolean) => void;
}

// `mousedown`'s default is what would focus the star; a focused star would take the row's
// arrow-key navigation with it, so it never takes focus.
function handleStarMouseDown(e: MouseEvent<HTMLButtonElement>) {
  e.preventDefault();
}

function ModelRow({ option, isCurrent, starred, onPick, onToggleStar }: ModelRowProps) {
  const label = option.label;
  // Stopping the click here is what keeps Radix's row `onClick` from selecting the model.
  function handleStarClick(e: MouseEvent<HTMLButtonElement>) {
    e.stopPropagation();
    onToggleStar(option, false);
  }
  function handleRowKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.target !== e.currentTarget || e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.key.toLowerCase() !== "f") return;
    // Also keeps Radix's typeahead from jumping to the next model starting with "f".
    e.preventDefault();
    e.stopPropagation();
    onToggleStar(option, true);
  }
  return (
    <DropdownMenu.Item
      className={styles.item}
      data-model-key={modelKey(option)}
      aria-keyshortcuts="F"
      onSelect={() => onPick(option.value, option.group)}
      onKeyDown={handleRowKeyDown}
    >
      <span className={styles.checkSlot} aria-hidden>
        {isCurrent && <Check size={14} />}
      </span>
      <span className={styles.label}>{label}</span>
      <span className={styles.modelId}>({option.value})</span>
      <button
        type="button"
        tabIndex={-1}
        className={starred ? `${styles.star} ${styles.starOn}` : styles.star}
        aria-label={starred ? `Remove ${label} from favourites` : `Add ${label} to favourites`}
        title={starred ? "Remove from favourites (F)" : "Add to favourites (F)"}
        onMouseDown={handleStarMouseDown}
        onClick={handleStarClick}
      >
        <Star size={14} fill={starred ? "currentColor" : "none"} aria-hidden />
      </button>
    </DropdownMenu.Item>
  );
}

export interface ModelMenuProps {
  /** `session.model` — undefined for a brand-new session with no known model yet. */
  currentModel?: string;
  /**
   * `session.modelProvider` — the current model's own LLM provider. Hoists that provider's
   * section to the top of the list, and keeps the checkmark on the right row when two providers
   * offer the same model id. Undefined (a stream update that carried no provider) degrades to
   * id-only matching, exactly as before this field existed.
   */
  currentModelProvider?: string;
  provider: string;
  /** The session's agent, if any — scopes the list to what that agent's process can switch to. */
  agentId?: string | null;
  /**
   * `modelProvider` is the model's OWN underlying LLM provider (e.g. `"anthropic"`) — REQUIRED
   * by `client.agent(id).setModel(provider, modelId)`'s `provider` argument. Never hardcode the
   * pi-studio provider (`"pi"`) here: Pi has no model registered under a provider literally
   * named "pi" (sprint-043's "Model not found: pi/<modelId>" bug).
   */
  onSelect: (modelId: string, modelProvider?: string) => void;
  /** Renders the visible trigger element (must forward ref/props via `DropdownMenu.Trigger
   * asChild` — a real `<button>`/`Button`, not a fragment). Receives the current model's id and
   * its human-readable name from the fetched list (undefined until that list resolves, or when
   * the model is not in it at all), so the caller can render `Name (id)` styled however it
   * likes. */
  renderTrigger: (currentModel: string | undefined, currentModelLabel?: string) => ReactNode;
}

export function ModelMenu({
  currentModel,
  currentModelProvider,
  provider,
  agentId,
  onSelect,
  renderTrigger,
}: ModelMenuProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  // Read-through cached by `[provider, agentId]` (`use-provider-models.ts`): once a session's
  // model list has been fetched once, reopening the menu shows it immediately (`isLoading: false`)
  // instead of a spinner every time, while TanStack Query refetches it in the background so it
  // stays current. Enabled while the menu is open OR while a model is selected — the trigger labels
  // that model with its human-readable NAME, which only this list carries (`session.model` is
  // the bare id), so gating the fetch on `open` alone left a freshly reloaded composer showing a
  // bare id until the user happened to open the picker. Panes on the same agent share one fetch.
  const { data, isLoading, isFetching, isError, error } = useProviderModels(
    provider,
    agentId,
    open || currentModel !== undefined,
  );
  const models = data ?? [];
  const favourites = useModelFavouritesStore((s) => s.favourites);
  const toggleFavourite = useModelFavouritesStore((s) => s.toggle);
  // Key of a row starred or unstarred from the keyboard: the row moves between sections (a new
  // element), so focus is put back on it after the render that moved it.
  const refocusKey = useRef<string | null>(null);

  // Reset the search query every time the menu opens (focus is placed by `onOpenAutoFocus` below).
  useEffect(() => {
    if (open) setQuery("");
  }, [open]);

  useEffect(() => {
    const key = refocusKey.current;
    if (key === null) return;
    refocusKey.current = null;
    const items = listRef.current?.querySelectorAll<HTMLElement>("[data-model-key]") ?? [];
    for (const row of items) {
      if (row.dataset.modelKey === key) {
        row.focus();
        break;
      }
    }
  }, [favourites]);

  // Refresh in the background on every open — the cached rows stay on screen meanwhile. Catches
  // what no other refetch trigger sees: a model added on a custom provider's endpoint (the daemon
  // syncs it first, throttled), a `models.json` edit, or a login under Settings → Model Providers.
  // A fetch already in flight (e.g. the one enabling the query just started) is joined.
  const queryClient = useQueryClient();
  const client = useConnectionStore((s) => s.client);
  useEffect(() => {
    if (open && client) refreshProviderModels(queryClient, client, provider, agentId);
  }, [open, client, queryClient, provider, agentId]);

  const rows = dedupeByModelKey(sortCurrentFirst(models, currentModel, currentModelProvider));
  const options: ComboboxOption<string>[] = rows.map((m) => ({
    value: m.id,
    label: m.label ?? m.id,
    description: m.id,
    group: m.provider,
  }));
  // `sortCurrentFirst` hoisted the current model — provider-qualified when known — to index 0,
  // so this is the one option the checkmark belongs on and the one the trigger labels. Compared
  // by IDENTITY below, which is the only comparison that stays right when two providers offer
  // the same id and the session knows which one it is on.
  const first = options[0];
  const currentOption = first?.value === currentModel ? first : undefined;
  const filtered = filterOptions(options, query);
  // Favourites the daemon does not offer, or the search rules out, are not in `filtered`, so
  // they are not listed.
  const ordered = orderMenuOptions(filtered, favourites);
  const groups = groupOptions(ordered.rest, {
    priorityGroup: currentModelProvider,
    // Pi reports a provider for every model today; a future/custom entry without one gets an
    // honest header instead of silently joining whichever section rendered last.
    ungroupedLabel: "Other",
  });
  const hasFavourites = ordered.favourites.length > 0;
  // Provider headers also show under a Favourites header: without them the rows below it would
  // read as favourites too.
  const showHeaders = hasFavourites || groups.length > 1;
  const starredKeys = new Set(favourites.map(favouriteKey));
  const isEmpty = !hasFavourites && groups.length === 0;

  function handleToggleStar(option: ComboboxOption<string>, viaKeyboard: boolean) {
    if (viaKeyboard) refocusKey.current = modelKey(option);
    toggleFavourite({ provider: option.group ?? "", modelId: option.value });
  }
  function renderRow(opt: ComboboxOption<string>): ReactNode {
    return (
      <ModelRow
        // Provider-qualified: the same id under two providers is two real rows.
        key={modelKey(opt)}
        option={opt}
        isCurrent={opt === currentOption}
        starred={starredKeys.has(modelKey(opt))}
        onPick={onSelect}
        onToggleStar={handleToggleStar}
      />
    );
  }
  const errorMessage = error instanceof Error ? error.message : "Failed to load models";

  // Radix's DropdownMenu.Content applies roving-focus typeahead to its Items; stop the search
  // input's keystrokes from bubbling there so typing filters instead of jumping to a matching item.
  // That also swallows the arrow keys Radix would use, so ArrowDown hands focus to the first
  // visible row explicitly — from there Radix's own Item navigation takes over.
  function handleSearchKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    e.stopPropagation();
    if (e.key === "Escape") setOpen(false);
    if (e.key === "ArrowDown") {
      const firstRow = listRef.current?.querySelector<HTMLElement>('[role="menuitem"]');
      if (firstRow) {
        e.preventDefault();
        firstRow.focus();
      }
    }
  }

  // Radix focuses the menu container on open, after any effect of ours could run — so the filter
  // field takes focus here instead, ready for typing the moment the menu appears. Spread as a
  // separately-typed object for the same reason as `CommandMenu.tsx`'s `preventOpenAutoFocus`:
  // Radix forwards `onOpenAutoFocus` at runtime but omits it from `DropdownMenuContentProps`.
  const focusSearchOnOpen: { onOpenAutoFocus: (event: Event) => void } = {
    onOpenAutoFocus: (event) => {
      event.preventDefault();
      searchRef.current?.focus();
    },
  };

  return (
    <DropdownMenu.Root open={open} onOpenChange={setOpen} modal={false}>
      <DropdownMenu.Trigger asChild>
        {renderTrigger(currentModel, currentOption?.label)}
      </DropdownMenu.Trigger>
      <MenuContent
        minWidth={240}
        align="end"
        sideOffset={6}
        className={styles.picker}
        {...focusSearchOnOpen}
      >
        <div className={styles.searchWrap}>
          <input
            ref={searchRef}
            className={styles.search}
            placeholder="Search models…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleSearchKeyDown}
          />
          {isFetching && !isLoading && (
            <Spinner
              size="xs"
              color="var(--pi-color-foregroundMuted)"
              className={styles.searchSpinner}
              aria-label="Refreshing models"
            />
          )}
        </div>
        {isLoading && (
          <div className={styles.state}>
            <Spinner size="sm" />
          </div>
        )}
        {/* A failed background refresh keeps the last good list (TanStack retains `data`); the
            error only replaces the list when there is nothing to show. */}
        {!isLoading && isError && data === undefined && (
          <div className={styles.stateError}>{errorMessage}</div>
        )}
        {!isLoading && data !== undefined && isEmpty && (
          <div className={styles.state}>No models found</div>
        )}
        {!isLoading && data !== undefined && !isEmpty && (
          <div ref={listRef} className={styles.list}>
            {hasFavourites && (
              <MenuGroup label={FAVOURITES_SECTION_LABEL}>
                {ordered.favourites.map(renderRow)}
              </MenuGroup>
            )}
            {groups.map((group) => (
              <MenuGroup key={group.key} label={showHeaders ? group.label : undefined}>
                {group.options.map(renderRow)}
              </MenuGroup>
            ))}
          </div>
        )}
      </MenuContent>
    </DropdownMenu.Root>
  );
}
