import Link from "next/link";
import { CHAIN_NAMES, EVM_CHAINS, MARKET_SOURCE_NAMES, NATIVE_SYMBOL, explorerUrl, safeLogoUrl, shortAddress, type EvmChain } from "@smia/shared";
import { countedUsd, getEvmBalances, type EvmBalances } from "@/lib/evm-read";
import { FallbackMarketProvider, pairSource } from "@/lib/market-fallback";
import { formatAmount } from "@/lib/format";
import { getRuntimeConfig } from "@/lib/runtime-settings";
import { logger } from "@/lib/logger";
import { ChainMark } from "./chain-tag";
import { QuickAdd } from "./quick-add";
import { TokenIcon } from "./token-icon";
import { VerifiedBadge } from "./verified-badge";
import { T } from "./t";

export const CHAIN_NAME: Record<EvmChain, string> = CHAIN_NAMES;

const usdText = (n: number) => `$${new Intl.NumberFormat("en-US", { notation: n >= 10_000 ? "compact" : "standard", maximumFractionDigits: 2 }).format(n)}`;
const priceText = (n: number) => {
  if (n >= 1) return `$${new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(n)}`;
  if (n >= 0.0001) return `$${n.toFixed(6)}`;
  return `$${n.toExponential(2)}`;
};

/** Token icon with a small chain badge overlaid at bottom-right, DeBank-style. */
function ChainTokenIcon({ url, text, chain, size = 28 }: { url: string | null | undefined; text: string; chain: EvmChain; size?: number }) {
  return (
    <span className="relative inline-flex shrink-0" style={{ width: size, height: size }}>
      <TokenIcon url={url} text={text} size={size} />
      <span className="absolute -bottom-0.5 -right-0.5 rounded-full ring-1 ring-base" style={{ width: size * 0.46, height: size * 0.46 }}>
        <ChainMark chain={chain} size={Math.round(size * 0.46)} />
      </span>
    </span>
  );
}

/** DeBank-style chain distribution bar segment colors. */
const CHAIN_BAR_COLORS: Record<EvmChain, string> = {
  ethereum: "#627EEA", base: "#0052FF", bnb: "#F3BA2F", robinhood: "#00C805",
};

/** All-chain portfolio view — DeBank-style layout with chain distribution + consolidated holdings table. */
export function MultiChainBalanceList({ results }: { results: { chain: EvmChain; balances: EvmBalances | null }[] }) {
  const filled = results.filter((r): r is { chain: EvmChain; balances: EvmBalances } => r.balances !== null);
  if (!filled.length) return <p className="text-sm text-muted"><T s={"No EVM balances found"} /></p>;
  const grandTotal = filled.reduce((sum, r) => sum + countedUsd(r.balances), 0);
  const chainTotals = filled.map((r) => ({ chain: r.chain, total: countedUsd(r.balances), balances: r.balances })).sort((a, b) => b.total - a.total);
  // Build a flat list of all tokens (including native) across chains, sorted by USD value desc.
  type HoldingRow = { chain: EvmChain; symbol: string; name: string | null; address: string | null; amount: number; priceUsd: number | null; valueUsd: number | null; logoUrl: string | null; priceSource?: string; isNative: boolean };
  const allHoldings: HoldingRow[] = [];
  for (const { chain, balances } of filled) {
    if (balances.native > 0 || balances.nativeUsd) {
      allHoldings.push({ chain, symbol: NATIVE_SYMBOL[chain], name: NATIVE_SYMBOL[chain], address: null, amount: balances.native, priceUsd: balances.nativeUsd !== null && balances.native > 0 ? balances.nativeUsd / balances.native : null, valueUsd: balances.nativeUsd, logoUrl: null, isNative: true });
    }
    for (const t of balances.tokens) {
      allHoldings.push({ chain, symbol: t.symbol ?? shortAddress(t.address, 4, 4), name: t.name, address: t.address, amount: t.amount, priceUsd: t.priceUsd, valueUsd: t.valueUsd, logoUrl: t.logoUrl, priceSource: t.priceSource, isNative: false });
    }
  }
  allHoldings.sort((a, b) => (b.valueUsd ?? -1) - (a.valueUsd ?? -1));

  return (
    <div className="space-y-4">
      {/* ── Grand total ── */}
      <div>
        <p className="text-xs text-muted uppercase tracking-wide"><T s={"Net Worth"} /></p>
        <p className="text-2xl font-bold tabular-nums">{grandTotal > 0 ? usdText(grandTotal) : "$0"}</p>
      </div>

      {/* ── Chain distribution bar + legend ── */}
      {grandTotal > 0 ? (
        <div className="space-y-2">
          <p className="text-xs font-medium text-muted"><T s={"Chain Distribution"} /></p>
          <div className="flex h-2 w-full overflow-hidden rounded-full bg-raised">
            {chainTotals.filter((c) => c.total > 0).map((c) => (
              <div key={c.chain} style={{ width: `${(c.total / grandTotal) * 100}%`, background: CHAIN_BAR_COLORS[c.chain] ?? "#555" }} title={`${CHAIN_NAMES[c.chain]}: ${usdText(c.total)}`} />
            ))}
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {chainTotals.map((c) => {
              const pct = grandTotal > 0 ? (c.total / grandTotal) * 100 : 0;
              return (
                <span key={c.chain} className="inline-flex items-center gap-1.5 text-xs">
                  <ChainMark chain={c.chain} size={14} />
                  <span className="font-medium">{CHAIN_NAMES[c.chain]}</span>
                  <span className="tabular-nums text-muted">{usdText(c.total)}</span>
                  <span className="tabular-nums text-muted">({pct < 0.1 && pct > 0 ? "<0.1" : pct.toFixed(1)}%)</span>
                </span>
              );
            })}
          </div>
        </div>
      ) : null}

      {/* ── Consolidated holdings table ── */}
      <div>
        <p className="mb-2 text-xs font-medium text-muted"><T s={"Wallet Holdings"} /> ({allHoldings.length})</p>
        {allHoldings.length === 0 ? (
          <p className="text-sm text-muted"><T s={"no holdings"} /></p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-line text-left text-xs text-muted">
                  <th className="pb-2 font-medium"><T s={"Token"} /></th>
                  <th className="pb-2 text-right font-medium"><T s={"Price"} /></th>
                  <th className="pb-2 text-right font-medium"><T s={"Amount"} /></th>
                  <th className="pb-2 text-right font-medium"><T s={"USD Value"} /></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {allHoldings.map((h, i) => (
                  <tr key={`${h.chain}-${h.address ?? "native"}-${i}`} className="group">
                    <td className="py-2">
                      <span className="flex items-center gap-2">
                        <ChainTokenIcon url={h.logoUrl} text={h.symbol} chain={h.chain} size={28} />
                        <span className="min-w-0">
                          <span className="flex items-center gap-1">
                            {h.address ? (
                              <Link className="truncate font-medium hover:underline" href={`/search?q=${h.address}`}>{h.symbol}</Link>
                            ) : (
                              <span className="font-medium">{h.symbol}</span>
                            )}
                            {h.address ? <VerifiedBadge chain={h.chain} address={h.address} compact /> : null}
                          </span>
                          <span className="block text-[11px] text-muted">{h.name && h.name !== h.symbol ? h.name : CHAIN_NAMES[h.chain]}</span>
                        </span>
                      </span>
                    </td>
                    <td className="py-2 text-right tabular-nums">{h.priceUsd !== null ? priceText(h.priceUsd) : <span className="text-muted">—</span>}</td>
                    <td className="py-2 text-right tabular-nums">{formatAmount(h.amount)}</td>
                    <td className="py-2 text-right tabular-nums font-medium">{h.valueUsd !== null ? usdText(h.valueUsd) : <span className="text-xs text-muted"><T s={"no price"} /></span>}{h.priceSource === "alchemy" ? <span className="block text-[11px] text-warn"><T s={"liquidity unknown, not in total"} /></span> : null}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* ── Token count / spam notice ── */}
      {filled.some((r) => r.balances.tokenCount !== null && r.balances.tokenCount > r.balances.tokens.length) ? (
        <p className="text-xs text-muted"><T s={"more tokens not listed"} /></p>
      ) : null}
      <p className="text-xs text-muted"><T s={"Token names are not verified; unsolicited spam tokens are common."} /></p>
    </div>
  );
}

export function EvmBalanceList({ chain, value }: { chain: EvmChain; value: EvmBalances }) {
  const total = countedUsd(value);
  return (
    <div className="space-y-2 text-sm">
      {total > 0 ? <p className="text-lg font-semibold tabular-nums">≈ {usdText(total)} <span className="text-xs font-normal text-muted"><T s={"estimated from market prices"} /></span></p> : null}
      <p className="font-semibold tabular-nums">{formatAmount(value.native)} {NATIVE_SYMBOL[chain]}{value.nativeUsd !== null ? ` · ${usdText(value.nativeUsd)}` : ""} <span className="font-normal text-muted">· <T s={"Transactions sent"} />: {value.sent}</span></p>
      {value.tokens.length ? <ul className="divide-y divide-line">{value.tokens.map((t) => (
        <li key={t.address} className="flex items-center justify-between gap-3 py-1">
          <TokenIcon url={t.logoUrl} text={t.symbol ?? "?"} />
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-1"><a className="truncate font-medium hover:underline" href={`/search?q=${t.address}`}>{t.symbol ?? shortAddress(t.address, 6, 6)}</a><VerifiedBadge chain={chain} address={t.address} compact /></span>
            <span className="block truncate text-[11px] text-muted" title={t.address}>{t.name ? `${t.name} · ` : ""}<span className="font-mono">{shortAddress(t.address, 4, 4)}</span></span>
          </span>
          <span className="shrink-0 text-right tabular-nums">{formatAmount(t.amount)}<span className="block text-[11px] text-muted">{t.valueUsd === null ? <T s={"no price"} /> : usdText(t.valueUsd)}{t.priceSource ? ` · ${MARKET_SOURCE_NAMES[t.priceSource]}` : ""}</span>{t.priceSource === "alchemy" ? <span className="block text-[11px] text-warn"><T s={"liquidity unknown, not in total"} /></span> : null}</span>
        </li>
      ))}</ul> : null}
      {value.tokenCount !== null && value.tokenCount > value.tokens.length ? <p className="text-xs text-muted">+{value.tokenCount - value.tokens.length}{value.more ? "+" : ""} <T s={"more tokens not listed"} /></p> : null}
      <p className="text-xs text-muted"><T s={"Token names are not verified; unsolicited spam tokens are common."} /></p>
    </div>
  );
}

const money = (n: number | undefined) => (n === undefined ? "—" : `$${new Intl.NumberFormat("en-US", { notation: n >= 1000 ? "compact" : "standard", maximumSignificantDigits: 4 }).format(n)}`);

/** What an unsaved 0x address is on each EVM chain. An address has the same form on all of them, so the chain is never guessed. */
export async function EvmSearch({ address }: { address: string }) {
  const cfg = await getRuntimeConfig();
  const market = new FallbackMarketProvider();
  const rows = await Promise.all(EVM_CHAINS.map(async (chain) => {
    const pair = cfg.mode === "live" ? await market.fetchPair(chain, address).catch((e) => { logger.warn("evm market lookup failed", { error: e instanceof Error ? e.message : "error" }); return null; }) : null;
    // A pair counts only when this address is one of its two tokens.
    const token = [pair?.baseToken, pair?.quoteToken].find((x) => x?.address?.toLowerCase() === address);
    const isBase = pair?.baseToken?.address?.toLowerCase() === address;
    return { chain, token, pair: token ? pair : null, isBase, balances: token ? null : await getEvmBalances(chain, address) };
  }));
  const isToken = rows.some((r) => r.token);
  return (
    <div className="space-y-3">
      {cfg.mode !== "live" ? <p className="text-sm text-muted"><T s={"Demo mode: no live provider is connected, so nothing is looked up."} /></p> : null}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {rows.map(({ chain, token, pair, isBase, balances }) => (
          <section key={chain} className="card card-pad space-y-2">
            <h2 className="text-sm font-semibold">{CHAIN_NAME[chain]}</h2>
            {token ? (
              <div className="text-sm">
                <TokenIcon url={pair?.info?.imageUrl ? safeLogoUrl(pair.info.imageUrl) : null} text={token.symbol ?? "?"} size={32} />
                {pair ? <p className="text-[11px] text-muted"><T s={"Source"} />: {MARKET_SOURCE_NAMES[pairSource(pair)]}</p> : null}
                <p className="font-semibold">{token.symbol} <span className="font-normal text-muted">{token.name}</span> <VerifiedBadge chain={chain} address={address} /></p>
                <p className="tabular-nums"><T s={"Price"} />: {money(isBase && pair?.priceUsd ? Number(pair.priceUsd) : undefined)}</p>
                <p className="tabular-nums"><T s={"Market cap"} />: {money(isBase ? pair?.marketCap : undefined)}</p>
                <p className="tabular-nums"><T s={"Liquidity"} />: {money(pair?.liquidity?.usd)}</p>
              </div>
            ) : balances ? <EvmBalanceList chain={chain} value={balances} />
              : <p className="text-xs text-muted">{cfg.alchemyKeys[chain] ? <T s={"No details available."} /> : <T s={"No Alchemy key is set for this chain."} />}</p>}
            <div className="flex flex-wrap items-start gap-2">
              {token || !isToken ? <QuickAdd chain={chain} address={address} mode={token ? "token" : "wallet"} label={token ? "Add as token" : "Add as wallet"} primary={Boolean(token) || (balances?.sent ?? 0) > 0} /> : null}
              {!token ? <Link className="btn" href={`/entity/${address}?chain=${chain}`}><T s={"Full profile"} /></Link> : null}
              <a className="btn" href={explorerUrl(chain, address)} target="_blank" rel="noopener noreferrer"><T s={"Open in explorer ↗"} /></a>
            </div>
          </section>
        ))}
      </div>
      {!isToken ? <div className="flex flex-wrap gap-2 text-sm"><span className="text-muted"><T s={"Is it a token contract?"} /></span>{EVM_CHAINS.map((c) => <QuickAdd key={c} chain={c} address={address} mode="token" label={`Add as token (${CHAIN_NAME[c]})`} />)}</div> : null}
    </div>
  );
}
