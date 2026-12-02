import { computePortfolio, type RelationshipEdge, type TokenIdentity, type Trade } from "@smia/shared";
import { formatDateTime } from "@/lib/format";
import { TokenLabel } from "./token-label";
import { T } from "@/components/t";

/** The wallet in a few plain sentences, counted from stored data only. */
export function WalletSummary({ trades, edges, address, tier, tokens }: {
  trades: Trade[]; edges: RelationshipEdge[]; address: string; tier: string; tokens: ReadonlyMap<string, TokenIdentity>;
}) {
  const { metrics } = computePortfolio(trades);
  const perToken = new Map<string, number>();
  for (const t of trades) perToken.set(t.tokenMint, (perToken.get(t.tokenMint) ?? 0) + 1);
  const top = [...perToken].sort((a, b) => b[1] - a[1]).slice(0, 5);
  const latest = trades.reduce<string | null>((m, t) => (!m || t.blockTime > m ? t.blockTime : m), null);
  const connected = new Set(edges.map((e) => (e.from === address ? e.to : e.from))).size;
  return (
    <section className="card card-pad mb-4 space-y-3" aria-labelledby="sum-h">
      <h2 id="sum-h" className="text-sm font-semibold"><T s={"At a glance"} /></h2>
      <p className="text-sm">
        {trades.length === 0
          ? <T s={"No trade history has been loaded for this wallet yet."} />
          : `Loaded history: ${metrics.trades.total} trades (${metrics.trades.buys} buys, ${metrics.trades.sells} sells) across ${metrics.trades.tokens} token${metrics.trades.tokens === 1 ? "" : "s"}. Latest trade ${formatDateTime(latest!)}.`}
        {" "}{connected === 0 ? <T s={"No connections found yet."} /> : `Connected to ${connected} other address${connected === 1 ? "" : "es"}.`}
        {" "}Research level: {tier}.
      </p>
      {top.length ? (
        <div>
          <div className="label"><T s={"Most traded tokens"} /></div>
          <ul className="mt-1 flex flex-wrap gap-2">
            {top.map(([mint, n]) => (
              <li key={mint} className="flex items-center gap-2 rounded-lg border border-line px-2.5 py-1.5 text-sm">
                <TokenLabel mint={mint} tokens={tokens} compact /> <span className="text-xs text-muted">{n}×</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
