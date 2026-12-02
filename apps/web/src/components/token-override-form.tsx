"use client";

import { useState, useTransition } from "react";
import { clearTokenOverrideAction, setTokenOverrideAction } from "@/app/tokens/[id]/actions";
import { T } from "@/components/t";

export function TokenOverrideForm({ tokenId, hasActiveOverride }: { tokenId: string; hasActiveOverride: boolean }) {
  const [pending, start] = useTransition();
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  const submit = (status: "pass" | "fail") =>
    start(async () => {
      const res = await setTokenOverrideAction(tokenId, status, note);
      if (res.ok) { setNote(""); setError(null); } else setError(res.error ?? "Override failed");
    });

  return (
    <div className="mt-3 space-y-2">
      <label className="label" htmlFor="override-note"><T s={"Audit note (required, min 10 characters)"} /></label>
      <textarea id="override-note" className="input w-full" rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Why is the automated result being overridden?" />
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn" disabled={pending || note.trim().length < 10} onClick={() => submit("pass")}><T s={"Override → allow queueing"} /></button>
        <button type="button" className="btn" disabled={pending || note.trim().length < 10} onClick={() => submit("fail")}><T s={"Override → block"} /></button>
        {hasActiveOverride ? <button type="button" className="btn" disabled={pending} onClick={() => start(async () => { const r = await clearTokenOverrideAction(tokenId); if (!r.ok) setError(r.error ?? "Failed"); })}><T s={"Clear override"} /></button> : null}
      </div>
      {error ? <p className="text-xs text-bad">{error}</p> : null}
    </div>
  );
}
