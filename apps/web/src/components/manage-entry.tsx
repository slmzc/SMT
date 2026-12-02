"use client";

import { useActionState } from "react";
import { CHAINS } from "@smia/shared";
import { correctEntryAction, removeEntryAction, type ManageState } from "@/app/manage-actions";
import { useT } from "./lang";

/** Correct or remove a saved wallet / token. The action opens the right page afterwards. */
export function ManageEntry({ kind, id, chain, address }: { kind: "wallet" | "token"; id: string; chain: string; address: string }) {
  const t = useT();
  const [fix, fixAction, fixing] = useActionState<ManageState | null, FormData>(correctEntryAction, null);
  const [del, delAction, deleting] = useActionState<ManageState | null, FormData>(removeEntryAction, null);
  const hidden = <><input type="hidden" name="kind" value={kind} /><input type="hidden" name="id" value={id} /></>;
  return (
    <details className="card card-pad" id="manage">
      <summary className="cursor-pointer text-sm font-semibold">{t("Edit or remove")}</summary>
      <form action={fixAction} className="mt-3 space-y-2">
        {hidden}
        <p className="text-xs text-muted">{t("Wrong address or chain? Save the correct one; the wrong entry is removed. Its history is not carried over.")}</p>
        <div className="flex flex-col gap-2 sm:flex-row">
          <label className="sr-only" htmlFor="fix-chain">{t("Chain")}</label>
          <select id="fix-chain" name="chain" defaultValue={chain} className="input sm:w-36">{CHAINS.map((c) => <option key={c} value={c}>{c}</option>)}</select>
          <label className="sr-only" htmlFor="fix-address">{t("Address")}</label>
          <input id="fix-address" name="address" defaultValue={address} required maxLength={100} className="input font-mono" />
          <button className="btn btn-primary shrink-0" disabled={fixing}>{t("Save correction")}</button>
        </div>
        {fix?.error ? <p className="text-sm text-bad" role="alert">{t(fix.error)}</p> : null}
      </form>
      <form action={delAction} className="mt-4 space-y-2 border-t border-line pt-3">
        {hidden}
        <p className="text-xs text-muted">{t(kind === "wallet" ? "Removing deletes this wallet with its notes, tags and history. Discovery may add it again; use Exclude to prevent that." : "Removing deletes this token with its research and early buyer records. Saved wallets stay. Discovery may add it again.")}</p>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="confirm" required /> {t("Yes, remove it permanently")}</label>
        <button className="btn btn-danger" disabled={deleting}>{t("Remove from the app")}</button>
        {del?.error ? <p className="text-sm text-bad" role="alert">{t(del.error)}</p> : null}
      </form>
    </details>
  );
}
