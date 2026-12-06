"use client";

import { ActionForm, SubmitButton } from "@/components/action-form";
import { useT } from "@/components/lang";
import type { ActionState } from "@/components/action-form";
import type { ReactNode } from "react";

type FormAction = (prev: ActionState | null, formData: FormData) => Promise<ActionState>;

interface SchedulerToggleProps {
  paused: boolean;
  setSchedulerPausedAction: FormAction;
}

export function SchedulerToggle({ paused, setSchedulerPausedAction }: SchedulerToggleProps) {
  const t = useT();
  return (
    <ActionForm action={setSchedulerPausedAction}>
      <input type="hidden" name="paused" value={paused ? "false" : "true"} />
      <SubmitButton className={`btn ${paused ? "btn-primary" : ""}`}>{paused ? t("Start scheduler") : t("Pause scheduler")}</SubmitButton>
    </ActionForm>
  );
}

interface JobActionsProps {
  jobId: string;
  suspended: boolean;
  resumeJobAction: FormAction;
  runJobAction: FormAction;
}

export function JobActions({ jobId, suspended, resumeJobAction, runJobAction }: JobActionsProps) {
  const t = useT();
  return (
    <div className="flex gap-2">
      {suspended ? (
        <ActionForm action={resumeJobAction}>
          <input type="hidden" name="job" value={jobId} />
          <SubmitButton className="btn">{t("Resume")}</SubmitButton>
        </ActionForm>
      ) : null}
      <ActionForm action={runJobAction}>
        <input type="hidden" name="job" value={jobId} />
        <SubmitButton className="btn">{t("Run now")}</SubmitButton>
      </ActionForm>
    </div>
  );
}

interface JobSettingsFormProps {
  jobId: string;
  enabled: boolean;
  intervalMinutes: number;
  dailyCallQuota: number;
  saveJobAction: FormAction;
}

export function JobSettingsForm({ jobId, enabled, intervalMinutes, dailyCallQuota, saveJobAction }: JobSettingsFormProps) {
  const t = useT();
  return (
    <ActionForm action={saveJobAction} className="flex flex-wrap items-end gap-3 text-sm">
      <input type="hidden" name="job" value={jobId} />
      <label className="flex items-center gap-2"><input type="checkbox" name="enabled" defaultChecked={enabled} /> Enabled</label>
      <label>Every (min)<input className="input mt-1 block w-28" type="number" name="intervalMinutes" min={1} max={10080} defaultValue={intervalMinutes} required /></label>
      <label>Daily call quota (0 = none)<input className="input mt-1 block w-32" type="number" name="dailyCallQuota" min={0} max={1000000} defaultValue={dailyCallQuota} required /></label>
      <SubmitButton className="btn">{t("Save")}</SubmitButton>
    </ActionForm>
  );
}
