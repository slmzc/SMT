"use client";

import { useActionState } from "react";
import { updateSourceAction, type SourceConfigState } from "@/app/radar/actions";
import { EDITABLE_FIELDS, FIELD_LABEL, type EditableField, type FieldLimits } from "@/lib/source-settings";
import { Badge } from "./ui";
import { T } from "@/components/t";

export interface SourceConfigFormProps {
  id: string;
  label: string;
  description: string;
  enabled: boolean;
  /** Current values; undefined = default in use. */
  values: Partial<Record<EditableField, number>>;
  limits: Record<EditableField, FieldLimits | null>;
  /** When set the whole form is disabled and this note is shown (cluster-members). */
  unavailableNote: string | null;
  registered: boolean;
}

export function SourceConfigForm(p: SourceConfigFormProps) {
  const [state, action, pending] = useActionState<SourceConfigState | null, FormData>(updateSourceAction, null);
  const locked = p.unavailableNote !== null;
  return (
    <form action={action} className="rounded-lg border border-line p-3" aria-label={`Configure ${p.label}`}>
      <input type="hidden" name="id" value={p.id} />
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="font-medium">{p.label}</div>
          <div className="text-xs text-muted">{p.description}</div>
        </div>
        <div className="flex items-center gap-2">
          {!p.registered ? <Badge title="Created on first save"><T s={"defaults"} /></Badge> : null}
          {locked ? <Badge tone="neutral"><T s={"Available after M6"} /></Badge> : null}
        </div>
      </div>
      {locked ? (
        <p className="mt-2 text-xs text-muted">{p.unavailableNote}</p>
      ) : (
        <>
          <label className="mt-3 flex min-h-11 items-center gap-2 text-sm">
            <input type="hidden" name="enabled" value="false" />
            <input type="checkbox" name="enabled" value="true" defaultChecked={p.enabled} disabled={pending} />
            Enabled
          </label>
          <div className="mt-2 grid gap-3 sm:grid-cols-3">
            {EDITABLE_FIELDS.map((f) => {
              const lim = p.limits[f];
              const err = state?.errors?.[f];
              if (!lim) {
                return (
                  <div key={f}>
                    <div className="label">{FIELD_LABEL[f]}</div>
                    <div className="text-xs text-muted"><T s={"None — this source makes 0 provider calls."} /></div>
                  </div>
                );
              }
              return (
                <div key={f}>
                  <label className="label" htmlFor={`${p.id}-${f}`}>{FIELD_LABEL[f]}</label>
                  <input
                    id={`${p.id}-${f}`}
                    name={f}
                    type="number"
                    inputMode="numeric"
                    min={lim.min}
                    max={lim.max}
                    step={1}
                    defaultValue={p.values[f] ?? ""}
                    placeholder={`default ${lim.default}`}
                    aria-invalid={err ? true : undefined}
                    aria-describedby={`${p.id}-${f}-h`}
                    className="input min-h-11"
                  />
                  <div id={`${p.id}-${f}-h`} className={`mt-0.5 text-xs ${err ? "text-bad" : "text-muted"}`}>{err ?? `${lim.min}–${lim.max} · blank = default ${lim.default}`}</div>
                </div>
              );
            })}
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <button type="submit" className="btn btn-primary min-h-11" disabled={pending}>{pending ? <T s={"Saving…"} /> : <T s={"Save"} />}</button>
            {state ? <span role="status" className={`text-sm ${state.ok ? "text-good" : "text-bad"}`}>{state.errors?.form ?? state.message}</span> : null}
          </div>
        </>
      )}
    </form>
  );
}
