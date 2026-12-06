"use client";

import { ActionForm, SubmitButton } from "@/components/action-form";
import { useT } from "@/components/lang";
import { addWebhookAddressAction, removeWebhookAddressAction, syncWebhookAction } from "./actions";

export function WebhookAddForm() {
  const t = useT();
  return (
    <ActionForm action={addWebhookAddressAction} resetOnSuccess>
      <div className="flex gap-2">
        <input name="address" placeholder={t("Solana address")} className="input flex-1 font-mono text-sm" required minLength={32} maxLength={64} />
        <SubmitButton className="btn-primary">{t("Add Address")}</SubmitButton>
      </div>
    </ActionForm>
  );
}

export function WebhookSyncButton() {
  const t = useT();
  return (
    <ActionForm action={syncWebhookAction}>
      <SubmitButton className="btn-primary whitespace-nowrap">
        {t("Sync All Wallets")}
      </SubmitButton>
    </ActionForm>
  );
}

export function WebhookAddressRow({ address }: { address: string }) {
  const t = useT();
  const short = `${address.slice(0, 6)}…${address.slice(-4)}`;
  return (
    <div className="flex items-center justify-between gap-2 rounded-lg px-3 py-2 hover:bg-raised/60 transition-colors group">
      <span className="font-mono text-sm truncate" title={address}>{short}</span>
      <ActionForm action={removeWebhookAddressAction}>
        <input type="hidden" name="address" value={address} />
        <SubmitButton className="btn text-xs opacity-0 group-hover:opacity-100 transition-opacity text-bad">
          {t("Remove")}
        </SubmitButton>
      </ActionForm>
    </div>
  );
}
