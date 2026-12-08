"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { CHAIN_NAMES, PORTFOLIO_CHAINS, exploreHref, nativeSymbol, portfolioTotal, shortAddress, type Chain, type ExploreRef, type PortfolioChain } from "@smia/shared";
import { formatAmount } from "@/lib/format";
import { ChainMark } from "./chain-tag";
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

/** One address on every network at once, in one list: the chain is shown on each coin, not chosen. */
export function PortfolioView({ chains, address, trail, syncChain = false }: { chains: PortfolioChain[]; address?: string; trail?: ExploreRef[]; syncChain?: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  // Which network's coins are listed. The first look is every network; a card narrows the list at once, with no reload.
  const [only, setOnly] = useState<Chain | "all">("all");
  const total = portfolioTotal(chains);
  const cards = chains.filter((c) => c.totalUsd > 0).sort((a, b) => b.totalUsd - a.totalUsd);
  const shown = only === "all" ? chains : chains.filter((c) => c.chain === only);
  const rows = shown.flatMap((c) => c.tokens.map((t) => ({ chain: c.chain, t })));
  const pick = (next: Chain | "all") => {
    setOnly(next);
    // The tabs that read one network (trades, connections) follow the same choice; only they are redrawn.
    if (syncChain && address && next !== "all") start(() => router.replace(exploreHref({ chain: next, address }, trail), { scroll: false }));
  };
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
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5" role="group" aria-label="Network">
        <button type="button" aria-pressed={only === "all"} onClick={() => pick("all")} className={`flex items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left ${only === "all" ? "border-accent bg-accent/10" : "border-line hover:bg-raised"}`}>
          <span className="grid h-[22px] w-[22px] shrink-0 place-items-center rounded-full bg-accent/15 text-[10px] font-bold text-accent">{cards.length}</span>
          <span className="min-w-0 leading-tight">
            <span className="block truncate text-xs text-muted"><T s={"All networks"} /></span>
            <span className="block text-sm font-semibold tabular-nums">{usdText(total)}</span>
          </span>
        </button>
        {cards.slice(0, 19).map((c) => {
          const pct = total > 0 ? (c.totalUsd / total) * 100 : 0;
          return (
            <button key={c.chain} type="button" aria-pressed={only === c.chain} onClick={() => pick(c.chain)} className={`flex items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left ${only === c.chain ? "border-accent bg-accent/10" : "border-line hover:bg-raised"} ${pending && only === c.chain ? "opacity-70" : ""}`}>
              <ChainMark chain={c.chain} size={22} />
              <span className="min-w-0 leading-tight">
                <span className="block truncate text-xs text-muted">{CHAIN_NAMES[c.chain]}</span>
                <span className="block text-sm font-semibold tabular-nums">{usdText(c.totalUsd)} <span className="text-[11px] font-normal text-muted">{pct > 0 && pct < 1 ? "<1" : Math.round(pct)}%</span></span>
              </span>
            </button>
          );
        })}
      </div>
      {cards.length > 19 ? <p className="text-xs text-muted">+{cards.length - 19} <T s={"more chains with holdings"} /></p> : null}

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
