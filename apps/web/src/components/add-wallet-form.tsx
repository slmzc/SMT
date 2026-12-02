"use client";

import { useActionState } from "react";
import Link from "next/link";
import { addWalletAction, type ActionState } from "@/app/wallets/actions";
import { T } from "@/components/t";

export function AddWalletForm() {
  const [state, action, pending] = useActionState<ActionState | null, FormData>(addWalletAction, null);
  return (
    <form action={action} className="card card-pad grid gap-3 sm:grid-cols-[130px_1fr] lg:grid-cols-[130px_1fr_1fr_160px_auto] lg:items-end">
      <div>
        <label className="label" htmlFor="add-chain"><T s={"Chain"} /></label>
        <select id="add-chain" name="chain" className="input" defaultValue="solana">
          <option value="solana">solana</option>
          <option value="ethereum">ethereum</option>
          <option value="base">base</option>
          <option value="bnb">bnb</option>
        </select>
      </div>
      <div>
        <label className="label" htmlFor="add-address"><T s={"Wallet address or .sol / .sns name"} /></label>
        <input id="add-address" name="address" required autoComplete="off" spellCheck={false} placeholder="Address, or paul.sol" className="input font-mono" />
      </div>
      <div>
        <label className="label" htmlFor="add-reason"><T s={"Reason (optional)"} /></label>
        <input id="add-reason" name="reason" maxLength={300} placeholder="Why add this wallet?" className="input" />
      </div>
      <div>
        <label className="label" htmlFor="add-tag"><T s={"Tag (optional)"} /></label>
        <input id="add-tag" name="tag" maxLength={32} placeholder="e.g. watch" className="input" />
      </div>
      <button type="submit" className="btn btn-primary sm:col-span-2 lg:col-span-1" disabled={pending}>
        {pending ? <T s={"Adding…"} /> : <T s={"Add wallet"} />}
      </button>
      {state ? (
        <p role="status" className={`text-sm sm:col-span-2 lg:col-span-5 ${state.ok ? "text-good" : "text-bad"}`}>
          {state.message}{" "}
          {state.ok && state.walletId ? <Link href={`/wallets/${state.walletId}`} className="underline"><T s={"Open profile"} /></Link> : null}
        </p>
      ) : null}
    </form>
  );
}
