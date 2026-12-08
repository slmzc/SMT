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

/** All-chain balance summary: shows balances across every EVM chain in a grid. */
export function MultiChainBalanceList({ results }: { results: { chain: EvmChain; balances: EvmBalances | null }[] }) {
  const filled = results.filter((r): r is { chain: EvmChain; balances: EvmBalances } => r.balances !== null);
  if (!filled.length) return <p className="text-sm text-muted"><T s={"No EVM balances found"} /></p>;
  const grandTotal = filled.reduce((sum, r) => sum + countedUsd(r.balances), 0);
  return (
    <div className="space-y-3">
      {grandTotal > 0 ? <p className="text-lg font-semibold tabular-nums">≈ {usdText(grandTotal)} <span className="text-xs font-normal text-muted"><T s={"Total across all chains"} /></span></p> : null}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {results.map(({ chain, balances }) => (
          <div key={chain} className="rounded-lg border border-line p-3 space-y-2">
            <h3 className="text-sm font-semibold flex items-center gap-1"><ChainMark chain={chain} />{CHAIN_NAMES[chain]}</h3>
            {balances ? <EvmBalanceList chain={chain} value={balances} /> : <p className="text-xs text-muted"><T s={"No balances found on this chain"} /></p>}
          </div>
        ))}
      </div>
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
