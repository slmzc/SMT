"use client";

import { CHAINS, CHAIN_NAMES } from "@smia/shared";
import { useActionState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { intakeTokenAction, type TokenIntakeState } from "@/app/tokens/actions";
import { T } from "@/components/t";

export function AddTokenForm() {
  const [state, action, pending] = useActionState<TokenIntakeState | null, FormData>(intakeTokenAction, null);
  const router = useRouter();
  // A newly added Solana token goes straight to its page, which starts finding early buyers.
  // For other chains, refresh the list so the new token appears without a full page reload.
  useEffect(() => {
    if (state?.ok && state.tokenId) {
      if (state.analyze) router.push(`/tokens/${state.tokenId}?analyze=1`);
      else router.refresh();
    }
  }, [state, router]);
  return (
    <form action={action} className="card card-pad grid gap-3 sm:grid-cols-2 lg:grid-cols-[160px_1.4fr_120px_120px_1fr_auto] lg:items-end">
      <div>
        <label className="label" htmlFor="token-chain"><T s={"Chain"} /></label>
        <select id="token-chain" name="chain" defaultValue="solana" className="input">
          {CHAINS.map((c) => <option key={c} value={c}>{CHAIN_NAMES[c]}</option>)}
        </select>
      </div>
      <div>
        <label className="label" htmlFor="token-address"><T s={"Contract / mint address"} /></label>
        <input id="token-address" name="address" required maxLength={100} className="input font-mono text-xs" placeholder="Token contract or mint address" />
      </div>
      <div>
        <label className="label" htmlFor="token-symbol"><T s={"Symbol"} /></label>
        <input id="token-symbol" name="symbol" maxLength={24} className="input" placeholder="Optional" />
      </div>
      <div>
        <label className="label" htmlFor="token-decimals"><T s={"Decimals"} /></label>
        <input id="token-decimals" name="decimals" type="number" min={0} max={30} className="input" placeholder="Optional" />
      </div>
      <div>
        <label className="label" htmlFor="token-name"><T s={"Name"} /></label>
        <input id="token-name" name="name" maxLength={120} className="input" placeholder="Optional" />
      </div>
      <button type="submit" className="btn btn-primary" disabled={pending}>{pending ? <T s={"Saving…"} /> : <T s={"Add & analyze"} />}</button>
      {state ? <p role="status" className={`sm:col-span-2 lg:col-span-7 text-sm ${state.ok ? "text-good" : "text-bad"}`}>{state.message}</p> : null}
    </form>
  );
}
