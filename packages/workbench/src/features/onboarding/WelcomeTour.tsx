/**
 * WelcomeTour — the welcome screens replayed as a modal over the workbench (`swe/features/
 * desktop-onboarding.md` § The tour replay; grill D18, P17). Close, Esc or "Get started" close it. It
 * reads no host state and sends nothing, so the connection stays as it is. The step lives in the
 * dialog's body, so each opening starts at the first screen. `WelcomeTourMount` opens it.
 */

import { useState } from "react";
import { Dialog } from "@av-pi-studio/ui-library";
import { type WelcomeStep } from "./onboarding-flow.js";
import { WelcomeScreens } from "./WelcomeScreens.js";
import styles from "./WelcomeTour.module.css";

export interface WelcomeTourProps {
  open: boolean;
  onOpenChange(open: boolean): void;
}

export function WelcomeTour({ open, onOpenChange }: WelcomeTourProps) {
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Welcome to Pi Studio"
      width={720}
      className={styles.tour}
      // `WelcomeScreens` puts focus on the headline.
      onOpenAutoFocus={(event) => event.preventDefault()}
    >
      <TourScreens onClose={() => onOpenChange(false)} />
    </Dialog>
  );
}

function TourScreens({ onClose }: { onClose(): void }) {
  const [step, setStep] = useState<WelcomeStep>("welcome-1");
  return <WelcomeScreens step={step} onStep={setStep} onFinish={onClose} />;
}
