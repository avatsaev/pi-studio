/**
 * InterestsStep — "Your research interests" (`swe/features/desktop-onboarding.md` R1–R8). Entered only
 * when `use-interests-eligibility.ts` said so. It waits for the persona's pack request ("Installing
 * science tools…", no buttons), reads `listSkills()` once the pack is installed and lists the pack's
 * categories as native checkboxes with Select all. Continue saves every package's choice with
 * `setSkillCategories` ("Saving…") and ends the step; a pack that did not install, or one with
 * nothing to choose, ends it without a screen. What the step decides is `interests-step.ts`; this
 * binds it to the stores and the client.
 */

import { useEffect, useRef, useState } from "react";
import { Spinner } from "@av-pi-studio/ui-library";
import { useOpenClient } from "../../lib/connection/connection-store.js";
import { appNameOf, appTitleOf } from "./app-name.js";
import {
  categoriesFor,
  INTERESTS_QUESTION,
  INTERESTS_TITLE,
  type InterestsGroup,
  type InterestsTicks,
  initialTicks,
  interestsContinueLabel,
  interestsOutcome,
  interestsPlan,
  interestsSubtitle,
  packIdentities,
  requestsFor,
  selectAllState,
  selectedText,
  toggleAll,
  toggleCategory,
} from "./interests-step.js";
import { usePackInstallStore } from "./pack-install-store.js";
import { type StepProps } from "./step-props.js";
import { StepFrame } from "./StepFrame.js";
import styles from "./InterestsStep.module.css";

export function InterestsStep({ flow, dispatch }: StepProps) {
  const client = useOpenClient();
  const pack = usePackInstallStore((s) => s.pack);
  const inFlight = usePackInstallStore((s) => s.inFlight);
  const response = usePackInstallStore((s) => s.response);
  const [groups, setGroups] = useState<InterestsGroup[] | null>(null);
  const [ticks, setTicks] = useState<InterestsTicks>(new Set());
  const [saving, setSaving] = useState(false);
  const listed = useRef(false);
  const selectAll = useRef<HTMLInputElement>(null);

  const request = { pack, inFlight, response };
  const plan = interestsPlan(request);
  const state = selectAllState(groups ?? [], ticks);

  useEffect(() => {
    if (plan.kind === "unavailable")
      dispatch({ type: "interestsEnded", outcome: { kind: "unavailable" } });
  }, [plan.kind, dispatch]);

  useEffect(() => {
    if (plan.kind !== "ready" || client === null || listed.current) return;
    listed.current = true;
    const identities = packIdentities(usePackInstallStore.getState());
    void client.listSkills().then(
      (list) => {
        const found = categoriesFor(identities, list);
        if (found.length === 0) {
          dispatch({ type: "interestsEnded", outcome: { kind: "skipped" } });
          return;
        }
        setTicks(initialTicks(found));
        setGroups(found);
      },
      () => dispatch({ type: "interestsEnded", outcome: { kind: "skipped" } }),
    );
  }, [plan.kind, client, dispatch]);

  useEffect(() => {
    if (selectAll.current) selectAll.current.indeterminate = state === "mixed";
  }, [state, groups]);

  const onContinue = (): void => {
    if (groups === null || client === null || saving) return;
    setSaving(true);
    const requests = requestsFor(groups, ticks);
    void Promise.all(
      requests.map((r) =>
        client.setSkillCategories(r.source, r.enabled).then(
          (answer) => answer.ok === true,
          () => false,
        ),
      ),
    ).then((answers) =>
      dispatch({ type: "interestsEnded", outcome: interestsOutcome(groups, ticks, answers) }),
    );
  };

  if (groups === null) {
    return (
      <StepFrame step="interests" title={INTERESTS_TITLE}>
        <div className={styles.status} role="status">
          <Spinner size="sm" aria-label="Working" />
          <span>{plan.kind === "installing" ? plan.text : ""}</span>
        </div>
      </StepFrame>
    );
  }

  return (
    <StepFrame
      step="interests"
      title={INTERESTS_TITLE}
      primary={{
        label: interestsContinueLabel(saving),
        disabled: saving || client === null,
        onClick: onContinue,
      }}
    >
      <p className={styles.question}>{INTERESTS_QUESTION}</p>
      <p className={styles.subtitle}>{interestsSubtitle(appTitleOf(appNameOf(flow.persona)))}</p>
      <div className={styles.panel}>
        <div className={styles.head}>
          <label className={styles.row}>
            <input
              ref={selectAll}
              type="checkbox"
              checked={state === "checked"}
              disabled={saving}
              onChange={() => setTicks(toggleAll(groups, ticks))}
            />
            <span className={styles.label}>Select all</span>
          </label>
          <span className={styles.count}>{selectedText(groups, ticks)}</span>
        </div>
        <div className={styles.divider} />
        {groups.flatMap((group) =>
          group.categories
            .filter((category) => !category.always)
            .map((category) => (
              <label key={category.key} className={styles.row}>
                <input
                  type="checkbox"
                  checked={ticks.has(category.key)}
                  disabled={saving}
                  onChange={() => setTicks(toggleCategory(ticks, category.key))}
                />
                <span className={styles.label}>{category.label}</span>
              </label>
            )),
        )}
      </div>
    </StepFrame>
  );
}
