"use client";

import { ActionForm, SubmitButton } from "@/components/action-form";
import { useT } from "@/components/lang";
import type { ActionState } from "@/components/action-form";
import type { ReactNode } from "react";

type FormAction = (prev: ActionState | null, formData: FormData) => Promise<ActionState>;

interface SettingsFormProps {
  groupId: string;
  groupTitle: string;
  children: ReactNode;
  saveSettingsAction: FormAction;
}

export function SettingsForm({ groupId, groupTitle, children, saveSettingsAction }: SettingsFormProps) {
  const t = useT();
  return (
    <ActionForm action={saveSettingsAction} className="space-y-3">
      <input type="hidden" name="group" value={groupId} />
      {children}
      <SubmitButton className="btn btn-primary">{t("Save")} {groupTitle.toLowerCase()}</SubmitButton>
    </ActionForm>
  );
}
