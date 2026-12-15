/**
 * SkillsPanel — the Settings dialog's Skills category (sprint-075/task-006 slice 1: list +
 * toggle; sprint-076/task-007 slice 2: remove, remove package, update all; sprint-077/task-007
 * slice 3: the toolbar Install skill… button, `InstallSkillDialog.tsx`). Lists every global
 * skill `useSkillsQuery()` resolves, grouped/ordered by `skills-presentation.ts#buildSkillGroups`,
 * with a client-side search box, a per-row toggle (`use-skills.ts#useSkillToggle`), a per-row
 * Remove shown only when `removable` (`use-skills.ts#useSkillRemove`), a toolbar Update all
 * (`use-skills.ts#useSkillUpdateAll`, Agent Skills only) rendering its result rows, package groups
 * that say Settings → Extensions manages the package itself, and a toolbar Install skill… opening
 * `InstallSkillDialog.tsx` — mounted unconditionally here (only its own `open` prop toggles) so
 * an in-flight install outlives the dialog being closed, see that file's own doc comment.
 *
 * All server access goes through the task-005/006/007 SDK methods (`listSkills`/
 * `setSkillEnabled`/`removeSkill`/`updateAllSkills`/`previewSkillSource`/`installSkills`/
 * `onSkillsChanged`) — never `client.connection.request` for this family. Remove/update-all/
 * install responses **replace** the cached list wholesale (never optimistic, unlike toggle) —
 * swe/features/skills-manager.md § Data flow.
 *
 * "Queued…" simplification: the spec names a "Queued…" state for a second mutation observed
 * while one is already in flight (cross-window `skills_changed`-driven), but leaves its exact
 * trigger ambiguous outside the install dialog's own two-installs-at-once case (which the
 * daemon's FIFO queue already covers without any client-side state — a second client simply
 * waits for its response, see § Acceptance). Each control here only disables and busies itself
 * while its own request is in flight ("Working…"/spinner) — simple and honest per the task
 * brief, and the daemon's own FIFO queueing means a second click from this same window while one
 * request is pending is simply not possible (the control is disabled).
 *
 * swe/features/skills-manager.md § Panel, § Toggle, § Remove, § Update all, § Install dialog, §
 * Error handling.
 */

import { useState, type ReactNode } from "react";
import { AlertTriangle, ChevronRight, Lock, Trash2 } from "lucide-react";
import type { SkillInfo, SkillsUpdateAllResponse } from "@av-pi-studio/protocol";
import {
  Button,
  EmptyState,
  Icon,
  IconButton,
  Spinner,
  StatusBadge,
  Switch,
  TextInput,
} from "@av-pi-studio/ui-library";
import { getHost } from "../../host/install.js";
import { InstallSkillDialog } from "./InstallSkillDialog.js";
import {
  buildSkillGroups,
  packageHeaderBadges,
  PACKAGE_OFF_NOTE,
  PACKAGE_UPDATE_NOTE,
  skillErrorMessage,
  skillRemoveConfirmText,
  UPDATE_ALL_CONFIRM_TEXT,
  updateAllTargetLabel,
  type CategoryRow,
  type SkillRowState,
} from "./skills-presentation.js";
import {
  useSkillCategoryToggle,
  useSkillRemove,
  useSkillsQuery,
  useSkillToggle,
  useSkillUpdateAll,
} from "./use-skills.js";
import styles from "./SkillsPanel.module.css";

export function SkillsPanel() {
  const { data, isLoading, isError, error } = useSkillsQuery();
  const { rowErrors, pending, toggle, clearRowError } = useSkillToggle();
  const categoryToggle = useSkillCategoryToggle();
  const removeSkills = useSkillRemove();
  const updateAll = useSkillUpdateAll();
  const [query, setQuery] = useState("");
  const [expandedCategories, setExpandedCategories] = useState<Set<string>>(() => new Set());
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(() => new Set());
  const [installDialogOpen, setInstallDialogOpen] = useState(false);

  function toggleGroupCollapsed(groupId: string) {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return next;
    });
  }

  function setCategoryExpanded(key: string, expanded: boolean) {
    setExpandedCategories((prev) => {
      if (prev.has(key) === expanded) return prev;
      const next = new Set(prev);
      if (expanded) next.add(key);
      else next.delete(key);
      return next;
    });
  }

  if (isLoading) {
    return (
      <EmptyState>
        <Spinner size="sm" /> Loading skills…
      </EmptyState>
    );
  }

  if (isError) {
    return (
      <EmptyState className={styles.errorState}>
        {error instanceof Error ? error.message : "Failed to load skills."}
      </EmptyState>
    );
  }

  if (!data) return null;

  if (!data.ok) {
    return (
      <EmptyState className={styles.errorState}>
        {skillErrorMessage(data.error, data.message) ?? "Could not load skills."}
      </EmptyState>
    );
  }

  const groups = buildSkillGroups(data.skills, data.packages, query);

  function handleRowToggle(skill: SkillInfo, enabled: boolean) {
    void toggle(skill, enabled);
  }

  function renderSkillRow(row: SkillRowState) {
    return (
      <SkillRow
        key={row.skill.path}
        row={row}
        error={rowErrors[row.skill.path]}
        pending={Boolean(pending[row.skill.path])}
        removeError={removeSkills.errors[row.skill.path]}
        removePending={Boolean(removeSkills.pending[row.skill.path])}
        onToggle={(enabled) => handleRowToggle(row.skill, enabled)}
        onDismissError={() => clearRowError(row.skill.path)}
        onRemove={() => handleRemoveSkill(row.skill)}
        onDismissRemoveError={() => removeSkills.clearError(row.skill.path)}
      />
    );
  }

  async function handleRemoveSkill(skill: SkillInfo) {
    if (!(await getHost().dialogs.confirm(skillRemoveConfirmText(skill)))) return;
    void removeSkills.removeSkill(skill);
  }

  async function handleUpdateAll() {
    if (!(await getHost().dialogs.confirm(UPDATE_ALL_CONFIRM_TEXT))) return;
    void updateAll.updateAll();
  }

  return (
    <div className={styles.panel}>
      <div className={styles.toolbar}>
        <TextInput
          className={styles.search}
          placeholder="Search skills…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Search skills"
        />
        <Button size="sm" variant="outline" loading={updateAll.pending} onClick={handleUpdateAll}>
          Update all
        </Button>
        <Button size="sm" onClick={() => setInstallDialogOpen(true)}>
          Install skill…
        </Button>
      </div>
      {updateAll.error && (
        <button
          type="button"
          className={styles.rowError}
          onClick={() => updateAll.updateAll().catch(() => {})}
        >
          {updateAll.error}
        </button>
      )}
      {updateAll.result && (
        <UpdateAllResults result={updateAll.result} onDismiss={updateAll.clearResult} />
      )}
      {groups.length === 0 ? (
        <EmptyState>{query ? "No skills match your search." : "No skills found."}</EmptyState>
      ) : (
        <div className={styles.groups}>
          {groups.map((group) => {
            const isCollapsed = collapsedGroups.has(group.id);
            const pkg = group.packageInfo;
            return (
              <div key={group.id} className={styles.group}>
                <button
                  type="button"
                  className={styles.groupHeader}
                  onClick={() => toggleGroupCollapsed(group.id)}
                  aria-expanded={!isCollapsed}
                >
                  <Icon
                    icon={ChevronRight}
                    size="xs"
                    className={!isCollapsed ? styles.chevronExpanded : undefined}
                  />
                  <span className={styles.groupLabel}>{group.label}</span>
                  {pkg && (
                    <span className={styles.groupBadges}>
                      {packageHeaderBadges(pkg).map((badge) => (
                        <StatusBadge
                          key={badge.label}
                          label={badge.label}
                          variant={badge.variant}
                        />
                      ))}
                    </span>
                  )}
                  <span className={styles.groupCount}>{group.rows.length}</span>
                </button>
                {!isCollapsed && (
                  <div className={styles.rows}>
                    {pkg && <p className={styles.packageNote}>{PACKAGE_UPDATE_NOTE}</p>}
                    {categoryToggle.available && group.categories && pkg ? (
                      <>
                        {group.categoriesLocked && (
                          <p className={styles.packageNote}>{PACKAGE_OFF_NOTE}</p>
                        )}
                        {categoryToggle.errors[pkg.source] && (
                          <button
                            type="button"
                            className={styles.rowError}
                            onClick={() => categoryToggle.clearError(pkg.source)}
                          >
                            {categoryToggle.errors[pkg.source]}
                          </button>
                        )}
                        {group.categories.map((category) => {
                          const key = `${group.id}\u0000${category.id}`;
                          const expanded = category.enabled && expandedCategories.has(key);
                          return (
                            <CategorySection
                              key={category.id}
                              category={category}
                              expanded={expanded}
                              switchDisabled={
                                Boolean(group.categoriesLocked) ||
                                Boolean(categoryToggle.pending[pkg.source])
                              }
                              onExpandedChange={(next) => setCategoryExpanded(key, next)}
                              onToggle={(enabled) => {
                                if (!enabled) setCategoryExpanded(key, false);
                                void categoryToggle.toggleCategory(
                                  pkg.source,
                                  category.id,
                                  enabled,
                                );
                              }}
                              renderSkillRow={renderSkillRow}
                            />
                          );
                        })}
                        {group.otherSkills && group.otherSkills.length > 0 && (
                          <>
                            <p className={styles.packageNote}>Other skills</p>
                            {group.otherSkills.map(renderSkillRow)}
                          </>
                        )}
                      </>
                    ) : (
                      group.rows.map(renderSkillRow)
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
      <p className={styles.footnote}>Changes apply to newly started agent sessions.</p>
      <InstallSkillDialog open={installDialogOpen} onOpenChange={setInstallDialogOpen} />
    </div>
  );
}

interface CategorySectionProps {
  category: CategoryRow;
  expanded: boolean;
  /** A category write is in flight for the package, or the package is switched off. */
  switchDisabled: boolean;
  onExpandedChange: (expanded: boolean) => void;
  onToggle: (enabled: boolean) => void;
  renderSkillRow: (row: SkillRowState) => ReactNode;
}

function CategorySection({
  category,
  expanded,
  switchDisabled,
  onExpandedChange,
  onToggle,
  renderSkillRow,
}: CategorySectionProps) {
  return (
    <div className={styles.category}>
      <div className={styles.categoryRow}>
        {category.enabled ? (
          <button
            type="button"
            className={styles.categoryHeader}
            aria-expanded={expanded}
            onClick={() => onExpandedChange(!expanded)}
          >
            <Icon
              icon={ChevronRight}
              size="xs"
              className={expanded ? styles.chevronExpanded : undefined}
            />
            <span className={styles.categoryLabel}>{category.label}</span>
          </button>
        ) : (
          <span className={styles.categoryHeader}>
            <span className={styles.categoryArrowSpacer} aria-hidden="true" />
            <span className={styles.categoryLabelMuted}>{category.label}</span>
          </span>
        )}
        {!expanded && category.countText && (
          <span className={styles.categoryCount}>{category.countText}</span>
        )}
        {category.always ? (
          <Icon icon={Lock} size="xs" aria-label="Always on" className={styles.categoryLock} />
        ) : (
          <Switch
            checked={category.enabled}
            disabled={switchDisabled}
            onCheckedChange={onToggle}
            aria-label={category.label}
          />
        )}
      </div>
      {expanded && (
        <div className={styles.categorySkills}>
          {category.emptyText ? (
            <p className={styles.categoryEmpty}>{category.emptyText}</p>
          ) : (
            category.skills.map(renderSkillRow)
          )}
        </div>
      )}
    </div>
  );
}

function UpdateAllResults({
  result,
  onDismiss,
}: {
  result: SkillsUpdateAllResponse;
  onDismiss: () => void;
}) {
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());

  function toggleExpanded(target: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(target)) next.delete(target);
      else next.add(target);
      return next;
    });
  }

  return (
    <div className={styles.updateAllResults}>
      {result.results.map((item) => {
        const isExpanded = expanded.has(item.target);
        return (
          <div key={item.target} className={styles.updateAllResultRow}>
            <div className={styles.updateAllResultHeader}>
              <StatusBadge
                label={item.ok ? "Succeeded" : "Failed"}
                variant={item.ok ? "success" : "error"}
              />
              <span className={styles.updateAllResultLabel}>
                {updateAllTargetLabel(item.target)}
              </span>
              {item.error && <span className={styles.updateAllResultError}>{item.error}</span>}
              {item.stderr && (
                <button
                  type="button"
                  className={styles.updateAllResultToggle}
                  onClick={() => toggleExpanded(item.target)}
                >
                  {isExpanded ? "Hide details" : "Show details"}
                </button>
              )}
            </div>
            {isExpanded && item.stderr && (
              <pre className={styles.updateAllResultStderr}>{item.stderr}</pre>
            )}
          </div>
        );
      })}
      <button type="button" className={styles.rowError} onClick={onDismiss}>
        Dismiss
      </button>
    </div>
  );
}

interface SkillRowProps {
  row: SkillRowState;
  error: string | undefined;
  pending: boolean;
  removeError: string | undefined;
  removePending: boolean;
  onToggle: (enabled: boolean) => void;
  onDismissError: () => void;
  onRemove: () => void;
  onDismissRemoveError: () => void;
}

function SkillRow({
  row,
  error,
  pending,
  removeError,
  removePending,
  onToggle,
  onDismissError,
  onRemove,
  onDismissRemoveError,
}: SkillRowProps) {
  const { skill, muted, toggleDisabled, badges, warnings, sharedPatternTooltip } = row;
  return (
    <div className={styles.row} title={sharedPatternTooltip ?? undefined}>
      <div className={styles.rowMain}>
        <div className={styles.rowTop}>
          <span className={muted ? styles.nameMuted : styles.name}>{skill.name}</span>
          {warnings.length > 0 && (
            <Icon
              icon={AlertTriangle}
              size="xs"
              color="var(--pi-color-statusWarning)"
              aria-label={warnings.join("; ")}
            />
          )}
          {badges.map((badge) => (
            <StatusBadge
              key={badge.label}
              label={badge.label}
              variant={badge.variant}
              className={styles.badge}
            />
          ))}
        </div>
        {skill.description && (
          <span className={muted ? styles.descriptionMuted : styles.description}>
            {skill.description}
          </span>
        )}
        {error && (
          <button type="button" className={styles.rowError} onClick={onDismissError}>
            {error}
          </button>
        )}
        {removeError && (
          <button type="button" className={styles.rowError} onClick={onDismissRemoveError}>
            {removeError}
          </button>
        )}
      </div>
      <div className={styles.rowActions}>
        <Switch
          checked={skill.enabled}
          disabled={toggleDisabled || pending}
          onCheckedChange={onToggle}
          aria-label={skill.name}
        />
        {skill.removable && (
          <IconButton
            aria-label={`Remove ${skill.name}`}
            disabled={removePending}
            onClick={onRemove}
          >
            {removePending ? <Spinner size="xs" /> : <Icon icon={Trash2} size="xs" />}
          </IconButton>
        )}
      </div>
    </div>
  );
}
