import { CHAIN_NAMES, PORTFOLIO_CHAINS, exploreHref, nativeSymbol, portfolioTotal, shortAddress, type Chain, type ExploreRef, type PortfolioChain } from "@smia/shared";
import { formatAmount } from "@/lib/format";
import { ChainMark } from "./chain-tag";
import { LiveLink } from "./live-link";
import { TokenIcon } from "./token-icon";
import { VerifiedBadge } from "./verified-badge";
import { T } from "./t";

const usdText = (n: number) => `$${new Intl.NumberFormat("en-US", { notation: n >= 10_000 ? "compact" : "standard", maximumFractionDigits: 2 }).format(n)}`;
const priceText = (n: number) => (n >= 1 ? `$${new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(n)}` : n >= 0.0001 ? `$${n.toFixed(6)}` : `$${n.toExponential(2)}`);

/** A token's icon with a small badge of the network it is on. The network's own coin is drawn as that coin. */
function CoinIcon({ url, text, chain, native, size = 32 }: { url: string | null; text: string; chain: Chain; native: boolean; size?: number }) {
  const badge = Math.round(size * 0.46);
  return (
    <span className="relative inline-flex shrink-0" style={{ width: size, height: size }}>
      {native ? <ChainMark chain={nativeSymbol(chain) === "ETH" ? "ethereum" : chain} size={size} /> : <TokenIcon url={url} text={text} size={size} />}
      <span className="absolute -bottom-0.5 -right-0.5 rounded-full ring-1 ring-base" style={{ width: badge, height: badge }}><ChainMark chain={chain} size={badge} /></span>
    </span>
  );
}

/** The total, for the corner of a page header. Waits for the scan on its own, so the page does not. */
export async function NetWorthFigure({ scan }: { scan: Promise<PortfolioChain[] | null> }) {
  const chains = await scan;
  return (
    <div className="text-right">
      <p className="text-[11px] uppercase tracking-wide text-muted"><T s={"Net Worth"} /></p>
      <p className="text-2xl font-bold tabular-nums">{chains ? usdText(portfolioTotal(chains)) : "—"}</p>
    </div>
  );
}

export async function PortfolioSection({ scan, address, trail, activeChain, linkChains = false }: { scan: Promise<PortfolioChain[] | null>; address: string; trail?: ExploreRef[]; activeChain?: Chain; linkChains?: boolean }) {
  const chains = await scan;
  if (!chains) return <p className="text-sm text-muted"><T s={"Balances were not read: no live provider, or today’s budget is used up."} /></p>;
  return <PortfolioView chains={chains} address={address} trail={trail} activeChain={activeChain} linkChains={linkChains} />;
}

/** One address on every network at once, in one list: the chain is shown on each coin, not chosen. */
export function PortfolioView({ chains, address, trail, activeChain, linkChains = false }: { chains: PortfolioChain[]; address?: string; trail?: ExploreRef[]; activeChain?: Chain; linkChains?: boolean }) {
  const total = portfolioTotal(chains);
  const cards = chains.filter((c) => c.totalUsd > 0 || c.chain === activeChain).sort((a, b) => b.totalUsd - a.totalUsd);
  const rows = chains.flatMap((c) => c.tokens.map((t) => ({ chain: c.chain, t })));
  const priced = rows.filter((r) => r.t.valueUsd !== null).sort((a, b) => b.t.valueUsd! - a.t.valueUsd!);
  const unpriced = rows.filter((r) => r.t.valueUsd === null);
  const line = ({ chain, t }: (typeof rows)[number], i: number) => {
    const native = t.address === null;
    const symbol = t.symbol ?? (native ? nativeSymbol(chain) : shortAddress(t.address!, 4, 4));
    return (
      <tr key={`${chain}-${t.address ?? "native"}-${i}`} className="hover:bg-raised/60">
        <td className="px-1 py-2.5">
          <span className="flex items-center gap-3">
            <CoinIcon url={t.logoUrl} text={symbol} chain={chain} native={native} />
            <span className="min-w-0">
              <span className="flex items-center gap-1">
                {t.address && address ? <a className="truncate font-semibold hover:underline" href={exploreHref({ chain, address: t.address }, trail)}>{symbol}</a> : <span className="font-semibold">{symbol}</span>}
                {t.address ? <VerifiedBadge chain={chain} address={t.address} compact /> : null}
              </span>
              <span className="block max-w-[14rem] truncate text-[11px] text-muted">{CHAIN_NAMES[chain]}{t.name && t.name !== symbol ? ` · ${t.name}` : ""}</span>
            </span>
          </span>
        </td>
        <td className="px-1 py-2.5 text-right tabular-nums">{t.priceUsd !== null ? priceText(t.priceUsd) : <span className="text-muted">—</span>}</td>
        <td className="px-1 py-2.5 text-right tabular-nums">{formatAmount(t.amount)}</td>
        <td className="px-1 py-2.5 text-right font-medium tabular-nums">{t.valueUsd !== null ? usdText(t.valueUsd) : <span className="text-xs font-normal text-muted"><T s={"no price"} /></span>}</td>
      </tr>
    );
  };
  const head = (
    <thead>
      <tr className="border-b border-line text-left text-xs text-muted">
        <th className="px-1 pb-2 font-medium"><T s={"Token"} /></th>
        <th className="px-1 pb-2 text-right font-medium"><T s={"Price"} /></th>
        <th className="px-1 pb-2 text-right font-medium"><T s={"Amount"} /></th>
        <th className="px-1 pb-2 text-right font-medium"><T s={"USD Value"} /></th>
      </tr>
    </thead>
  );
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
        {cards.slice(0, 15).map((c) => {
          const pct = total > 0 ? (c.totalUsd / total) * 100 : 0;
          const cls = `flex items-center gap-2.5 rounded-xl border px-3 py-2.5 ${c.chain === activeChain ? "border-accent bg-accent/10" : "border-line"}`;
          const body = (
            <>
              <ChainMark chain={c.chain} size={22} />
              <span className="min-w-0 leading-tight">
                <span className="block truncate text-xs text-muted">{CHAIN_NAMES[c.chain]}</span>
                <span className="block text-sm font-semibold tabular-nums">{usdText(c.totalUsd)} <span className="text-[11px] font-normal text-muted">{pct > 0 && pct < 1 ? "<1" : Math.round(pct)}%</span></span>
              </span>
            </>
          );
          return address && linkChains ? <LiveLink key={c.chain} className={`${cls} hover:bg-raised`} href={exploreHref({ chain: c.chain, address }, trail)}>{body}</LiveLink> : <div key={c.chain} className={cls}>{body}</div>;
        })}
      </div>
      {cards.length > 15 ? <p className="text-xs text-muted">+{cards.length - 15} <T s={"more chains with holdings"} /></p> : null}

      {rows.length === 0 ? <p className="text-sm text-muted"><T s={"no holdings"} /></p> : (
        <div className="-mx-1 overflow-x-auto">
          <table className="w-full min-w-[32rem] text-sm">
            {head}
            <tbody className="divide-y divide-line">{priced.map(line)}</tbody>
          </table>
          {unpriced.length ? (
            <details className="mt-3 px-1">
              <summary className="cursor-pointer text-sm text-muted"><T s={"Tokens with no market price"} /> ({unpriced.length})</summary>
              <p className="mt-1 text-xs text-warn"><T s={"Anyone can send an unwanted token to any address. These are not counted in the total."} /></p>
              <table className="mt-2 w-full min-w-[32rem] text-sm">{head}<tbody className="divide-y divide-line">{unpriced.map(line)}</tbody></table>
            </details>
          ) : null}
        </div>
      )}
      <p className="text-xs text-muted">{PORTFOLIO_CHAINS.length} <T s={"networks scanned"} />. <T s={"Token names are not verified; unsolicited spam tokens are common."} /></p>
    </div>
  );
}
