/**
 * ProviderStep — "Connect a model provider" (`swe/features/desktop-onboarding.md` § 4, § Behavior provider
 * step; grill D5, P5). Shown only when the daemon offers provider login and no provider has a credential
 * (`provider-step.ts#providerStepShows`; otherwise the flow moves on to the summary by itself). It is
 * Settings → Model Providers' own list (`ModelProvidersPanel`) with its own `LoginDialog`, because the
 * Settings dialog is not mounted during the onboarding. Continue is enabled once one provider is
 * configured; Skip always. A list that could not be read shows its error with Skip.
 */

import { useEffect } from "react";
import { Button, Spinner } from "@av-pi-studio/ui-library";
import { useProviderAuthList } from "../../hooks/use-provider-auth-list.js";
import { useConnectionStore } from "../../lib/connection/connection-store.js";
import { LoginDialog } from "../provider-auth/LoginDialog.js";
import { ModelProvidersPanel } from "../provider-auth/ModelProvidersPanel.js";
import { useProviderAuthUiStore } from "../provider-auth/provider-auth-store.js";
import { providerConfigured, providerStepShows } from "./provider-step.js";
import { type StepProps } from "./step-props.js";
import { StepFrame } from "./StepFrame.js";
import styles from "./ProviderStep.module.css";

const TITLE = "Connect a model provider";

/** A login in flight is cancelled before the step is left. */
function cancelPendingLogin(): void {
  useProviderAuthUiStore.getState().cancelLogin();
}

export function ProviderStep({ flow, dispatch }: StepProps) {
  const capable = useConnectionStore((s) => Boolean(s.serverInfo?.features?.["providerAuth"]));
  const list = useProviderAuthList(capable);
  const pendingLogin = useProviderAuthUiStore((s) => s.pendingLogin !== null);

  // The answer of the skip rule, once: skipped for a daemon that has a credential or no login.
  const shows = providerStepShows(capable, { status: list.status, data: list.data });
  useEffect(() => {
    if (flow.providers === "checking" && shows !== null) {
      dispatch({ type: "providersChecked", show: shows });
    }
  }, [flow.providers, shows, dispatch]);

  useEffect(() => cancelPendingLogin, []);

  if (flow.providers !== "list") {
    return (
      <StepFrame
        step="provider"
        title={TITLE}
        primary={{ label: "Continue", disabled: true, onClick: () => {} }}
      >
        <div className={styles.checking} role="status">
          <Spinner size="sm" aria-label="Checking" />
          <span>Checking for a model provider…</span>
        </div>
      </StepFrame>
    );
  }

  const next = (): void => {
    cancelPendingLogin();
    dispatch({ type: "continue" });
  };
  return (
    <StepFrame
      step="provider"
      title={TITLE}
      primary={{
        label: "Continue",
        disabled: pendingLogin || !providerConfigured(list.data),
        onClick: next,
      }}
      actions={
        <Button size="sm" variant="outline" onClick={next}>
          Skip
        </Button>
      }
    >
      <p className={styles.intro}>
        Pi needs a model provider to answer. Log in to one, or skip this and do it later in Settings
        → Model Providers.
      </p>
      <div className={styles.panel}>
        <ModelProvidersPanel />
      </div>
      <LoginDialog />
    </StepFrame>
  );
}
