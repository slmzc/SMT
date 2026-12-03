import Link from "next/link";
import { shortAddress, type Chain, type TokenIdentity } from "@smia/shared";
import type { ClusterData } from "@/lib/cluster-coins";
import { TokenCard } from "./token-card";
import { Badge } from "./ui";
import { T } from "@/components/t";

/** The coins one cluster is tied to, and how its members are tied to each. */
export function ClusterCoins({ chain, size, data, names }: { chain: Chain; size: number; data: ClusterData; names: ReadonlyMap<string, TokenIdentity> }) {
  const item = (c: ClusterData["coins"][number]) => (
    <li key={c.mint} className="space-y-1.5 rounded-lg border border-line px-2.5 py-2">
      <TokenCard chain={chain} address={c.mint} identity={names.get(`${chain}|${c.mint}`)} />
      <div className="flex flex-wrap gap-1">
        <Badge tone={c.wallets.length > 1 ? "accent" : "neutral"}>{c.wallets.length} of {size} wallets</Badge>
        {c.count.won ? <Badge tone="good">{c.count.won} won</Badge> : null}
        {c.count.early ? <Badge tone="info">{c.count.early} bought early</Badge> : null}
        {c.count.created ? <Badge tone="warn" title="Recorded as the creator (inferred)">★ DEV</Badge> : null}
        {c.count.traded ? <Badge>{c.count.traded} traded</Badge> : null}
        {c.count.moved ? <Badge>{c.count.moved} sent or received</Badge> : null}
      </div>
      <div className="flex flex-wrap gap-x-2 text-[11px]">
        {c.wallets.slice(0, 3).map((w) => <Link key={w} className="font-mono text-muted underline" href={`/entity/${w}${chain === "solana" ? "" : `?chain=${chain}`}`}>{shortAddress(w, 4, 4)}</Link>)}
        {c.wallets.length > 3 ? <span className="text-muted">+{c.wallets.length - 3}</span> : null}
      </div>
    </li>
  );
  const grid = "mt-1 grid gap-2 sm:grid-cols-2 xl:grid-cols-3";
  return (
    <div>
      <div className="label"><T s={"Coins this cluster is connected to"} /></div>
      {data.coins.length ? (
        <>
          <ul className={grid}>{data.coins.slice(0, 6).map(item)}</ul>
          {data.coins.length > 6 ? (
            <details className="mt-2 text-sm">
              <summary className="cursor-pointer font-medium"><T s={"More coins"} /> ({data.coins.length - 6 + data.more})</summary>
              <ul className={grid}>{data.coins.slice(6).map(item)}</ul>
              {data.more ? <p className="mt-1 text-xs text-muted">{data.more} more not listed.</p> : null}
            </details>
          ) : null}
        </>
      ) : (
        <p className="text-sm text-muted"><T s={"No coin is recorded for these wallets yet. Open a wallet and refresh its trade history, or analyze a token they bought."} /></p>
      )}
      {data.historyRead ? null : <p className="mt-1 text-xs text-muted"><T s={"Only coins from token analyses are shown here; trade histories are read for the first 12 clusters."} /></p>}
    </div>
  );
}
