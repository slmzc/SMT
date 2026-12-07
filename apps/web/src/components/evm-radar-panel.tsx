import Link from "next/link";
import { CHAIN_NAMES, NATIVE_SYMBOL, formatLKDateTime } from "@smia/shared";
import type { EvmRadarView } from "@/lib/evm-radar";
import { T } from "@/components/t";
import { ChainMark } from "./chain-tag";
import { Badge } from "./ui";
import { TokenIcon } from "./token-icon";

export function EvmRadarPanel({ view, window }: { view: EvmRadarView; window: string }) {
  if (view.followed === 0) return null;
  return (
    <section className="card card-pad mb-4" aria-labelledby="evm-radar-h">
      <h2 id="evm-radar-h" className="text-sm font-semibold"><T s={"Buys by followed EVM wallets"} /> · {window}</h2>
      <p className="mt-0.5 text-xs text-muted"><T s={"From trades already stored; as fresh as each wallet's last check. Calculated from transfers, not advice."} /></p>
      {view.rows.length === 0 ? (
        <p className="mt-2 text-sm text-muted"><T s={"No buys in this period."} /></p>
      ) : (
        <ul className="mt-2 divide-y divide-line text-sm">
          {view.rows.map((r) => (
            <li key={`${r.chain}|${r.mint}`} className="py-2">
              <div className="flex flex-wrap items-center gap-2">
                <TokenIcon url={r.logoUrl} text={r.symbol} />
                <Link className="font-semibold underline" href={`/search?q=${r.mint}`}>{r.symbol}</Link>
                <Badge tone="neutral"><span className="inline-flex items-center gap-1"><ChainMark chain={r.chain} />{CHAIN_NAMES[r.chain]}</span></Badge>
                <Badge tone={r.independent >= 2 ? "good" : "neutral"}>{r.independent} <T s={"independent buyers"} /></Badge>
                <span className="text-muted">
                  {r.boughtNative > 0 ? `${r.boughtNative.toFixed(4)} ${NATIVE_SYMBOL[r.chain]}` : ""}
                  {r.boughtNative > 0 && r.boughtUsd > 0 ? " + " : ""}
                  {r.boughtUsd > 0 ? `$${r.boughtUsd.toFixed(0)}` : ""} · {formatLKDateTime(r.lastBuyAt)}
                </span>
              </div>
              <p className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-muted">
                {r.buyers.map((b) => <Link key={b.walletId} className="underline" href={`/wallets/${b.walletId}`}>{view.walletName(b.address)}{b.exited ? " (sold)" : ""}</Link>)}
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
