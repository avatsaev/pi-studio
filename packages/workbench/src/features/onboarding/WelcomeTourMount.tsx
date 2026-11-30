/**
 * WelcomeTourMount — what the shell mounts for the tour replay (`swe/features/desktop-onboarding.md`
 * § The tour replay, O8). It listens to the host's `onTourRequest` and renders the lazy
 * `WelcomeTour` from the first request on, so the screens and their images are not loaded by a
 * workbench that never shows them. Renders nothing, and subscribes to nothing, without the host's
 * `onboarding` member (the browser).
 */

import { lazy, Suspense, useEffect, useState } from "react";
import { getHost } from "../../host/install.js";
import { type HostOnboarding } from "../../host/types.js";

const WelcomeTour = lazy(() =>
  import("./WelcomeTour.js").then((m) => ({ default: m.WelcomeTour })),
);

export function WelcomeTourMount() {
  const onboarding = getHost().onboarding;
  return onboarding ? <TourListener onboarding={onboarding} /> : null;
}

function TourListener({ onboarding }: { onboarding: HostOnboarding }) {
  const [requested, setRequested] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(
    () =>
      onboarding.onTourRequest(() => {
        setRequested(true);
        setOpen(true);
      }),
    [onboarding],
  );

  return requested ? (
    <Suspense fallback={null}>
      <WelcomeTour open={open} onOpenChange={setOpen} />
    </Suspense>
  ) : null;
}
