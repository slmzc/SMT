"use client";

import Link from "next/link";
import { useActionState } from "react";
import { importWalletsAction, type ImportState } from "@/app/wallets/actions";
import { T } from "@/components/t";

export function ImportWallets() {
  const [state, action, pending] = useActionState<ImportState | null, FormData>(importWalletsAction, null);
  return (
    <details className="card card-pad">
      <summary className="cursor-pointer text-sm font-semibold"><T s={"Import many wallets (addresses or .sol / .sns names)"} /></summary>
      <form action={action} className="mt-3 space-y-2">
        <label className="label" htmlFor="import-lines"><T s={"One per line, optionally followed by a comma and your label (up to 50)"} /></label>
        <textarea id="import-lines" name="lines" rows={6} required spellCheck={false} className="input py-2 font-mono" placeholder={"paul.sol\nbuyer.sns, early one\nWalletAddress…, from X"} />
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="follow" defaultChecked /> Follow them (their buys appear on the front page)</label>
        <button type="submit" className="btn btn-primary" disabled={pending}>{pending ? <T s={"Importing…"} /> : <T s={"Import"} />}</button>
      </form>
      {state ? (
        <div className="mt-3 text-sm" role="status">
          <p className="font-medium">{state.message}</p>
          <ul className="mt-1 space-y-1">
            {state.results.map((r, i) => (
              <li key={i} className={r.ok ? "text-good" : "text-bad"}>
                <span className="break-all font-mono">{r.line}</span> — {r.note} {r.walletId ? <Link className="underline" href={`/wallets/${r.walletId}`}><T s={"open"} /></Link> : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </details>
  );
}
