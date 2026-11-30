import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { getHost } from "../host/install.js";
import { type WorkbenchHost } from "../host/types.js";
import { warnOnce } from "./context.js";
import { onboardingRunStage } from "./onboarding-gate.js";
import { WorkbenchBoot } from "./WorkbenchBoot.js";
import { WorkbenchProvider } from "./WorkbenchProvider.js";
import { WorkspaceShell } from "./WorkspaceShell.js";

/** Loaded only when the host has an onboarding to show (desktop, stage not `"done"`). */
const Onboarding = lazy(() =>
  import("../features/onboarding/Onboarding.js").then((m) => ({ default: m.Onboarding })),
);

/** Mounted `Workbench` instances. The application's state is module-level, so one per document. */
let mounted = 0;

/**
 * The onboarding while the host's stage is not `"done"`, then the boot sequence and the shell. The
 * boot sequence (`useConnectionBoot`, `useResumeSignal`, …) and the shell (the daemon lifecycle
 * reactions) are not mounted before the hand-over, so nothing connects and no daemon starts until
 * the onboarding has a daemon (`swe/features/desktop-onboarding.md` O10, D17).
 */
function WorkbenchContent() {
  // Read once: the host turns "done" when the chosen daemon connects, before the onboarding ends.
  const [stage] = useState(() => onboardingRunStage(getHost()));
  const [ended, setEnded] = useState(false);
  const onEnd = useCallback(() => setEnded(true), []);

  if (stage !== null && !ended) {
    return (
      <Suspense fallback={null}>
        <Onboarding stage={stage} onEnd={onEnd} />
      </Suspense>
    );
  }
  return (
    <>
      <WorkbenchBoot />
      <WorkspaceShell />
    </>
  );
}

/** The whole application: providers, the boot sequence and the default three-column shell. */
export function Workbench({ host }: { host?: WorkbenchHost }) {
  useEffect(() => {
    mounted += 1;
    if (mounted > 1) {
      warnOnce(
        "workbench",
        "More than one <Workbench> is mounted in this document; they share all state. Mount one.",
      );
    }
    return () => {
      mounted -= 1;
    };
  }, []);

  return (
    <WorkbenchProvider host={host}>
      <WorkbenchContent />
    </WorkbenchProvider>
  );
}
