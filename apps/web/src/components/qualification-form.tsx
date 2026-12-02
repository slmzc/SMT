"use client";

import { useActionState } from "react";
import { saveQualificationAction, type QualificationState } from "@/app/radar/actions";
import { QUAL_FIELDS, QUAL_LABEL, QUAL_LIMITS, type QualField } from "@/lib/qualification-settings";
import { Badge } from "./ui";
import { T } from "@/components/t";

export function QualificationForm({ values, version }: { values: Partial<Record<QualField, number>>; version: string }) {
  const [state, action, pending] = useActionState<QualificationState | null, FormData>(saveQualificationAction, null);
  return (
    <form action={action} className="rounded-lg border border-line p-3" aria-label="Qualification rules">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="font-medium">Qualification ({version})</div>
          <div className="text-xs text-muted"><T s={"Preliminary screen — scored அல்ல. A candidate passes only if every minimum is met on its stored swap history. Changes apply to the next processing run; past decisions stay as they are."} /></div>
        </div>
        <Badge tone="neutral"><T s={"Estimated"} /></Badge>
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-3">
        {QUAL_FIELDS.map((f) => {
          const lim = QUAL_LIMITS[f];
          const err = state?.errors?.[f];
          return (
            <div key={f}>
              <label className="label" htmlFor={`qual-${f}`}>{QUAL_LABEL[f]}</label>
              <input id={`qual-${f}`} name={f} type="number" inputMode="numeric" min={lim.min} max={lim.max} step={1} defaultValue={values[f] ?? ""} placeholder={`default ${lim.default}`} aria-invalid={err ? true : undefined} aria-describedby={`qual-${f}-h`} className="input min-h-11" />
              <div id={`qual-${f}-h`} className={`mt-0.5 text-xs ${err ? "text-bad" : "text-muted"}`}>{err ?? `${lim.min}–${lim.max} · blank = default ${lim.default}`}</div>
            </div>
          );
        })}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button type="submit" className="btn btn-primary min-h-11" disabled={pending}>{pending ? <T s={"Saving…"} /> : <T s={"Save"} />}</button>
        {state ? <span role="status" className={`text-sm ${state.ok ? "text-good" : "text-bad"}`}>{state.errors?.form ?? state.message}</span> : null}
      </div>
    </form>
  );
}
