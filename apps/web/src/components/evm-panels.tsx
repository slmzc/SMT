import { CHAIN_NAMES, NATIVE_SYMBOL, exploreHref, shortAddress, type EvmChain, type ExploreRef } from "@smia/shared";
import { countedUsd, type EvmBalances } from "@/lib/evm-read";
import { formatAmount } from "@/lib/format";
import { ChainMark } from "./chain-tag";
import { TokenIcon } from "./token-icon";
import { VerifiedBadge } from "./verified-badge";
import { T } from "./t";

const usdText = (n: number) => `$${new Intl.NumberFormat("en-US", { notation: n >= 10_000 ? "compact" : "standard", maximumFractionDigits: 2 }).format(n)}`;
const priceText = (n: number) => {
  if (n >= 1) return `$${new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(n)}`;
  if (n >= 0.0001) return `$${n.toFixed(6)}`;
  return `$${n.toExponential(2)}`;
};

/** Token icon with a small chain badge overlaid at bottom-right, DeBank-style. */
function ChainTokenIcon({ url, text, chain, size = 28, native = false }: { url: string | null | undefined; text: string; chain: EvmChain; size?: number; native?: boolean }) {
  return (
    <span className="relative inline-flex shrink-0" style={{ width: size, height: size }}>
      {native ? <ChainMark chain={chain === "bnb" ? "bnb" : "ethereum"} size={size} /> : <TokenIcon url={url} text={text} size={size} />}
      <span className="absolute -bottom-0.5 -right-0.5 rounded-full ring-1 ring-base" style={{ width: size * 0.46, height: size * 0.46 }}>
        <ChainMark chain={chain} size={Math.round(size * 0.46)} />
      </span>
    </span>
  );
}

/** DeBank-style portfolio: one net worth, every chain's coins in one table, each coin carrying its network icon. */
export function MultiChainBalanceList({ results, address, trail, activeChain }: { results: { chain: EvmChain; balances: EvmBalances | null }[]; address?: string; trail?: ExploreRef[]; activeChain?: EvmChain }) {
  const filled = results.filter((r): r is { chain: EvmChain; balances: EvmBalances } => r.balances !== null);
  if (!filled.length) return <p className="text-sm text-muted"><T s={"No EVM balances found"} /></p>;
  const chainTotals = filled.map((r) => ({ chain: r.chain, total: countedUsd(r.balances) })).sort((a, b) => b.total - a.total);
  const grandTotal = chainTotals.reduce((n, c) => n + c.total, 0);
  type Row = { chain: EvmChain; symbol: string; name: string | null; address: string | null; amount: number; priceUsd: number | null; valueUsd: number | null; logoUrl: string | null; unpriced: boolean };
  const rows: Row[] = [];
  for (const { chain, balances } of filled) {
    if (balances.native > 0) rows.push({ chain, symbol: NATIVE_SYMBOL[chain], name: null, address: null, amount: balances.native, priceUsd: balances.nativeUsd !== null ? balances.nativeUsd / balances.native : null, valueUsd: balances.nativeUsd, logoUrl: null, unpriced: false });
    for (const t of balances.tokens) rows.push({ chain, symbol: t.symbol ?? shortAddress(t.address, 4, 4), name: t.name, address: t.address, amount: t.amount, priceUsd: t.priceUsd, valueUsd: t.priceSource === "alchemy" ? null : t.valueUsd, logoUrl: t.logoUrl, unpriced: t.priceSource === "alchemy" });
  }
  rows.sort((a, b) => (b.valueUsd ?? -1) - (a.valueUsd ?? -1));
  const hidden = filled.reduce((n, r) => n + Math.max(0, (r.balances.tokenCount ?? 0) - r.balances.tokens.length), 0);
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs uppercase tracking-wide text-muted"><T s={"Net Worth"} /></p>
          <p className="text-3xl font-bold tabular-nums">{usdText(grandTotal)}</p>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
          {chainTotals.map(({ chain, total }) => {
            const pct = grandTotal > 0 ? (total / grandTotal) * 100 : 0;
            const body = (
              <>
                <ChainMark chain={chain} size={20} />
                <span className="min-w-0 leading-tight">
                  <span className="block text-xs text-muted">{CHAIN_NAMES[chain]}</span>
                  <span className="block text-sm font-semibold tabular-nums">{usdText(total)} <span className="text-[11px] font-normal text-muted">{pct > 0 && pct < 1 ? "<1" : Math.round(pct)}%</span></span>
                </span>
              </>
            );
            const cls = `flex items-center gap-2.5 rounded-xl border px-3 py-2.5 ${chain === activeChain ? "border-accent bg-accent/10" : "border-line"}`;
            return address ? <a key={chain} className={`${cls} hover:bg-raised`} href={exploreHref({ chain, address }, trail)}>{body}</a> : <div key={chain} className={cls}>{body}</div>;
          })}
      </div>

      {rows.length === 0 ? <p className="text-sm text-muted"><T s={"no holdings"} /></p> : (
        <div className="-mx-1 overflow-x-auto">
          <table className="w-full min-w-[32rem] text-sm">
            <thead>
              <tr className="border-b border-line text-left text-xs text-muted">
                <th className="px-1 pb-2 font-medium"><T s={"Token"} /></th>
                <th className="px-1 pb-2 text-right font-medium"><T s={"Price"} /></th>
                <th className="px-1 pb-2 text-right font-medium"><T s={"Amount"} /></th>
                <th className="px-1 pb-2 text-right font-medium"><T s={"USD Value"} /></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map((r, i) => (
                <tr key={`${r.chain}-${r.address ?? "native"}-${i}`} className="hover:bg-raised/60">
                  <td className="px-1 py-2.5">
                    <span className="flex items-center gap-3">
                      <ChainTokenIcon url={r.logoUrl} text={r.symbol} chain={r.chain} size={32} native={r.address === null} />
                      <span className="min-w-0">
                        <span className="flex items-center gap-1">
                          {r.address ? <a className="truncate font-semibold hover:underline" href={exploreHref({ chain: r.chain, address: r.address }, trail)}>{r.symbol}</a> : <span className="font-semibold">{r.symbol}</span>}
                          {r.address ? <VerifiedBadge chain={r.chain} address={r.address} compact /> : null}
                        </span>
                        {r.name && r.name !== r.symbol ? <span className="block max-w-[14rem] truncate text-[11px] text-muted">{r.name}</span> : null}
                      </span>
                    </span>
                  </td>
                  <td className="px-1 py-2.5 text-right tabular-nums">{r.priceUsd !== null ? priceText(r.priceUsd) : <span className="text-muted">—</span>}</td>
                  <td className="px-1 py-2.5 text-right tabular-nums">{formatAmount(r.amount)}</td>
                  <td className="px-1 py-2.5 text-right font-medium tabular-nums">
                    {r.valueUsd !== null ? usdText(r.valueUsd) : <span className="text-xs font-normal text-muted"><T s={"no price"} /></span>}
                    {r.unpriced ? <span className="block text-[11px] font-normal text-warn"><T s={"liquidity unknown, not in total"} /></span> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {hidden > 0 ? <p className="text-xs text-muted">+{hidden} <T s={"more tokens not listed"} /></p> : null}
      <p className="text-xs text-muted"><T s={"Token names are not verified; unsolicited spam tokens are common."} /></p>
    </div>
  );
}
