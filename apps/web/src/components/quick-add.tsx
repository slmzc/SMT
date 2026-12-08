"use client";

import { useActionState } from "react";
import { quickAddAction } from "@/app/search/actions";
import { T } from "@/components/t";

export type QuickAddMode = "token" | "token-analyze" | "wallet" | "wallet-follow";

/** A single button that saves the address straight away and opens it. */
export function QuickAdd({ chain, address, mode, label, primary = false, expected, withName = false }: { chain: string; address: string; mode: QuickAddMode; label: string; primary?: boolean; expected?: string; withName?: boolean }) {
  const [state, action, pending] = useActionState(quickAddAction, null);
  return (
    <form action={action} className={withName ? "flex flex-wrap items-start gap-2" : "inline-flex flex-col items-start gap-1"}>
      <input type="hidden" name="chain" value={chain} />
      <input type="hidden" name="address" value={address} />
      <input type="hidden" name="mode" value={mode} />
      {expected ? <input type="hidden" name="expected" value={expected} /> : null}
      {withName ? <input name="label" maxLength={80} className="input w-44" placeholder="Name (optional)" aria-label="Name" /> : null}
      <button type="submit" className={primary ? "btn btn-primary" : "btn"} disabled={pending}>{pending ? <T s={"Adding…"} /> : label}</button>
      {state?.message ? <span role="alert" className="text-xs text-bad">{state.message}</span> : null}
    </form>
  );
}
