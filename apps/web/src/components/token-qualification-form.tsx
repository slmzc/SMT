"use client";

import { useActionState } from "react";
import { tokenQualificationDefaults, type TokenQualificationSettingsPatch } from "@smia/shared";
import { saveTokenQualificationAction, type TokenQualificationFormState } from "@/app/radar/actions";
import { TOKEN_SETTING_GROUPS } from "@/lib/token-settings-form";
import { Badge } from "./ui";
import { T } from "@/components/t";

/** Token qualification thresholds (SMR-M4). Blank = default; every save is audited; past evaluations are not rewritten. */
export function TokenQualificationForm({ values, version }: { values: TokenQualificationSettingsPatch; version: string }) {
  const [state, action, pending] = useActionState<TokenQualificationFormState | null, FormData>(saveTokenQualificationAction, null);
  const current = (key: keyof typeof tokenQualificationDefaults) => (values as Record<string, number | boolean | undefined>)[key];
  return (
    <form action={action} className="rounded-lg border border-line p-3" aria-label="Token qualification thresholds">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="font-medium">Token qualification ({version})</div>
          <div className="text-xs text-muted"><T s={"Thresholds for the token screen. Missing evidence is always “unknown”, never a pass. New values apply the next time a token is evaluated; earlier results and manual overrides stay as recorded."} /></div>
        </div>
        <Badge tone="neutral"><T s={"Screen, not advice"} /></Badge>
      </div>
      <div className="mt-3 space-y-4">
        {TOKEN_SETTING_GROUPS.map((g) => (
          <fieldset key={g.title}>
            <legend className="mb-1 text-xs font-semibold text-muted">{g.title}</legend>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {g.fields.map((f) => {
                const err = state?.errors?.[f.key];
                const def = tokenQualificationDefaults[f.key];
                const cur = current(f.key);
                if (f.kind === "bool") {
                  return (
                    <label key={f.key} className="flex min-h-11 items-start gap-2 text-sm">
                      <input type="checkbox" name={f.key} defaultChecked={typeof cur === "boolean" ? cur : Boolean(def)} className="mt-1" />
                      <span>{f.label}<span className="block text-xs text-muted">{f.hint}</span></span>
                    </label>
                  );
                }
                return (
                  <div key={f.key}>
                    <label className="label" htmlFor={`tq-${f.key}`}>{f.label}</label>
                    <input id={`tq-${f.key}`} name={f.key} type="number" inputMode="decimal" min={0} step={f.kind === "count" ? 1 : "any"} defaultValue={typeof cur === "number" ? cur : ""} placeholder={`default ${String(def)}`} aria-invalid={err ? true : undefined} aria-describedby={`tq-${f.key}-h`} className="input min-h-11" />
                    <div id={`tq-${f.key}-h`} className={`mt-0.5 text-xs ${err ? "text-bad" : "text-muted"}`}>{err ?? `${f.hint} Blank = default.`}</div>
                  </div>
                );
              })}
            </div>
          </fieldset>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button type="submit" className="btn btn-primary min-h-11" disabled={pending}>{pending ? <T s={"Saving…"} /> : <T s={"Save"} />}</button>
        {state ? <span role="status" className={`text-sm ${state.ok ? "text-good" : "text-bad"}`}>{state.errors?.form ?? state.message}</span> : null}
      </div>
    </form>
  );
}
