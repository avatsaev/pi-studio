/**
 * SummaryStep — the last screen (`swe/features/desktop-onboarding.md` § 4, O12, C1; grill P6): the daemon
 * (name, kind, version), the provider state and, for "Scientist", the pack's state with Retry on a
 * failure. A daemon below the app's minimum version gets the outdated-daemon warning again. "Start using
 * Pi Studio" ends the onboarding; a pack that is still installing then gives a toast when it settles
 * (`pack-install-store.ts`). What it shows is `summary-step.ts`.
 */

import { Button } from "@av-pi-studio/ui-library";
import { useProviderAuthList } from "../../hooks/use-provider-auth-list.js";
import { getHost } from "../../host/install.js";
import { useConnectionStore, useOpenClient } from "../../lib/connection/connection-store.js";
import { useDaemons } from "../daemons/use-daemons.js";
import { useExtensionPacksQuery } from "../extensions/use-extension-packs.js";
import { type PackTone } from "./pack-install.js";
import { usePackInstallStore } from "./pack-install-store.js";
import { type StepProps } from "./step-props.js";
import { StepFrame } from "./StepFrame.js";
import { summaryButtonLabel, summaryView } from "./summary-step.js";
import styles from "./SummaryStep.module.css";

const TONE_CLASSES: Record<PackTone, string> = {
  success: styles.success!,
  warning: styles.warning!,
  danger: styles.danger!,
  muted: styles.muted!,
};

export function SummaryStep({ flow, dispatch }: StepProps) {
  const serverInfo = useConnectionStore((s) => s.serverInfo);
  const client = useOpenClient();
  const snapshot = useDaemons();
  const providerAuth = Boolean(serverInfo?.features?.["providerAuth"]);
  const providers = useProviderAuthList(providerAuth);
  const pack = usePackInstallStore((s) => s.pack);
  const inFlight = usePackInstallStore((s) => s.inFlight);
  const response = usePackInstallStore((s) => s.response);
  const packs = useExtensionPacksQuery();

  const current = snapshot?.entries.find((entry) => entry.id === snapshot.currentId);
  const view = summaryView({
    entry: current === undefined ? null : { name: current.name, kind: current.kind },
    hostname: serverInfo?.hostname,
    version: serverInfo?.version,
    minDaemonVersion: getHost().app.minDaemonVersion,
    providerAuth,
    providers: { status: providers.status, data: providers.data },
    persona: flow.persona,
    pack: { pack, inFlight, response },
    interests: flow.interests.outcome,
    prerequisites: packs.data?.packs.find((p) => p.id === pack)?.prerequisites ?? [],
  });

  return (
    <StepFrame
      step="summary"
      title="You are all set"
      primary={{
        label: summaryButtonLabel(flow.persona),
        onClick: () => dispatch({ type: "finish" }),
      }}
      actions={
        view.packRetry && (
          <Button
            size="sm"
            variant="secondary"
            disabled={client === null}
            onClick={() => client && void usePackInstallStore.getState().retry(client)}
          >
            Retry
          </Button>
        )
      }
    >
      <dl className={styles.rows}>
        {view.rows.map((row) => (
          <div key={row.label} className={styles.row}>
            <dt className={styles.label}>{row.label}</dt>
            <dd className={row.tone === null ? styles.value : TONE_CLASSES[row.tone]}>
              {row.text}
            </dd>
          </div>
        ))}
      </dl>
      {view.warning !== null && (
        <p className={styles.notice} role="alert">
          {view.warning}
        </p>
      )}
    </StepFrame>
  );
}
