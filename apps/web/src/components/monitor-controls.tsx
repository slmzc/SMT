"use client";

import { ActionForm, SubmitButton } from "@/components/action-form";
import { useT } from "@/components/lang";
import type { ActionState } from "@/components/action-form";

type FormAction = (prev: ActionState | null, formData: FormData) => Promise<ActionState>;

interface MonitorToggleProps {
  paused: boolean;
  setMonitoringPausedAction: FormAction;
}

export function MonitorToggle({ paused, setMonitoringPausedAction }: MonitorToggleProps) {
  const t = useT();
  return (
    <ActionForm action={setMonitoringPausedAction}>
      <input type="hidden" name="paused" value={paused ? "false" : "true"} />
      <SubmitButton className={`btn ${paused ? "btn-primary" : ""}`}>{paused ? t("Start monitoring") : t("Pause monitoring")}</SubmitButton>
    </ActionForm>
  );
}

interface RunMonitorProps {
  disabled: boolean;
  runMonitorNowAction: FormAction;
}

export function RunMonitorButton({ disabled, runMonitorNowAction }: RunMonitorProps) {
  const t = useT();
  return (
    <ActionForm action={runMonitorNowAction}>
      <SubmitButton className="btn" disabled={disabled}>{t("Run now")}</SubmitButton>
    </ActionForm>
  );
}

interface WalletProblemActionsProps {
  walletId: string;
  canRetry: boolean;
  muted: boolean;
  retryWalletAction: FormAction;
  muteWalletAction: FormAction;
}

export function WalletProblemActions({ walletId, canRetry, muted, retryWalletAction, muteWalletAction }: WalletProblemActionsProps) {
  const t = useT();
  return (
    <div className="flex gap-2">
      {canRetry ? (
        <ActionForm action={retryWalletAction}>
          <input type="hidden" name="walletId" value={walletId} />
          <SubmitButton className="btn">{t("Retry")}</SubmitButton>
        </ActionForm>
      ) : null}
      <ActionForm action={muteWalletAction}>
        <input type="hidden" name="walletId" value={walletId} />
        <input type="hidden" name="muted" value={muted ? "false" : "true"} />
        <SubmitButton className="btn">{muted ? t("Unmute") : t("Mute")}</SubmitButton>
      </ActionForm>
    </div>
  );
}
