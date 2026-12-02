"use client";

import { useActionState } from "react";
import { CHAINS } from "@smia/shared";
import { importLabelsAction, type LabelActionState } from "@/app/relationships/labels/actions";
import { T, TOption } from "@/components/t";

/** Preview first (nothing saved), then import. Columns: address, label (required); chain, category, aliases, entity, source_id, confidence, observed_at, evidence, license_note (optional). */
export function LabelImportForm() {
  const [state, action, pending] = useActionState<LabelActionState | null, FormData>(importLabelsAction, null);
  return (
    <form action={action} className="space-y-3">
      <div className="grid gap-2 sm:grid-cols-[2fr_1fr_1fr]">
        <div>
          <label className="label" htmlFor="li-source"><T s={"Source name"} /></label>
          <input id="li-source" name="source" required maxLength={60} className="input" placeholder="e.g. my-exchange-list-2026-12" />
        </div>
        <div>
          <label className="label" htmlFor="li-chain"><T s={"Default chain"} /></label>
          <select id="li-chain" name="chain" className="input" defaultValue="solana">{CHAINS.map((c) => <option key={c} value={c}>{c}</option>)}</select>
        </div>
        <div>
          <label className="label" htmlFor="li-format"><T s={"Format"} /></label>
          <select id="li-format" name="format" className="input" defaultValue="auto"><TOption value="auto" s={"Detect"} /><option value="csv">CSV</option><option value="json">JSON</option></select>
        </div>
      </div>
      <div>
        <label className="label" htmlFor="li-license"><T s={"Licence / usage note (kept with every label)"} /></label>
        <input id="li-license" name="licenseNote" maxLength={300} className="input" placeholder="e.g. own research, internal use only" />
      </div>
      <div className="grid gap-2 sm:grid-cols-[2fr_1fr]">
        <div>
          <label className="label" htmlFor="li-text"><T s={"Paste CSV or JSON (max 2000 rows)"} /></label>
          <textarea id="li-text" name="text" rows={6} className="input py-2 font-mono text-xs" placeholder={"address,label,category,confidence,observed_at,evidence\n…"} />
        </div>
        <div>
          <label className="label" htmlFor="li-file"><T s={"…or upload a file (max 1 MB)"} /></label>
          <input id="li-file" name="file" type="file" accept=".csv,.json,text/csv,application/json" className="input py-1.5" />
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" name="intent" value="preview" className="btn" disabled={pending}><T s={"Preview (saves nothing)"} /></button>
        <button type="submit" name="intent" value="import" className="btn btn-primary" disabled={pending}><T s={"Import"} /></button>
      </div>
      {state ? (
        <div role="status" className="text-xs">
          <p className={state.ok ? "text-muted" : "text-bad"}>{state.message}</p>
          {state.details?.length ? <ul className="mt-1 list-disc space-y-0.5 pl-5 text-muted">{state.details.map((d, i) => <li key={i}>{d}</li>)}</ul> : null}
        </div>
      ) : null}
    </form>
  );
}
