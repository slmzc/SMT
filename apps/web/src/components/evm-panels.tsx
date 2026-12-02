import { EVM_CHAINS, NATIVE_SYMBOL, explorerUrl, type EvmChain } from "@smia/shared";
import { getEvmBalances, type EvmBalances } from "@/lib/evm-read";
import { DexScreenerMarketProvider } from "@/lib/dexscreener-market";
import { formatAmount } from "@/lib/format";
import { getRuntimeConfig } from "@/lib/runtime-settings";
import { logger } from "@/lib/logger";
import { QuickAdd } from "./quick-add";
import { T } from "./t";

export const CHAIN_NAME: Record<EvmChain, string> = { ethereum: "Ethereum", base: "Base", bnb: "BNB Smart Chain" };

export function EvmBalanceList({ chain, value }: { chain: EvmChain; value: EvmBalances }) {
  return (
    <div className="space-y-1 text-sm">
      <p className="font-semibold tabular-nums">{formatAmount(value.native)} {NATIVE_SYMBOL[chain]} <span className="font-normal text-muted">· <T s={"Transactions sent"} />: {value.sent}</span></p>
      {value.tokens.length ? <ul className="space-y-0.5">{value.tokens.map((t) => (
        <li key={t.address} className="flex justify-between gap-3"><span className="truncate" title={t.address}>{t.symbol ?? t.address}</span><span className="tabular-nums">{formatAmount(t.amount)}</span></li>
      ))}</ul> : null}
      {value.tokenCount !== null && value.tokenCount > value.tokens.length ? <p className="text-xs text-muted">+{value.tokenCount - value.tokens.length}</p> : null}
      <p className="text-xs text-muted"><T s={"Token names are not verified; unsolicited spam tokens are common."} /></p>
    </div>
  );
}

const money = (n: number | undefined) => (n === undefined ? "—" : `$${new Intl.NumberFormat("en-US", { notation: n >= 1000 ? "compact" : "standard", maximumSignificantDigits: 4 }).format(n)}`);

/** What an unsaved 0x address is on each EVM chain. An address has the same form on all of them, so the chain is never guessed. */
export async function EvmSearch({ address }: { address: string }) {
  const cfg = await getRuntimeConfig();
  const market = new DexScreenerMarketProvider();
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
      <div className="grid gap-3 lg:grid-cols-3">
        {rows.map(({ chain, token, pair, isBase, balances }) => (
          <section key={chain} className="card card-pad space-y-2">
            <h2 className="text-sm font-semibold">{CHAIN_NAME[chain]}</h2>
            {token ? (
              <div className="text-sm">
                <p className="font-semibold">{token.symbol} <span className="font-normal text-muted">{token.name}</span></p>
                <p className="tabular-nums"><T s={"Price"} />: {money(isBase && pair?.priceUsd ? Number(pair.priceUsd) : undefined)}</p>
                <p className="tabular-nums"><T s={"Market cap"} />: {money(isBase ? pair?.marketCap : undefined)}</p>
                <p className="tabular-nums"><T s={"Liquidity"} />: {money(pair?.liquidity?.usd)}</p>
              </div>
            ) : balances ? <EvmBalanceList chain={chain} value={balances} />
              : <p className="text-xs text-muted">{cfg.alchemyKeys[chain] ? <T s={"No details available."} /> : <T s={"No Alchemy key is set for this chain."} />}</p>}
            <div className="flex flex-wrap items-start gap-2">
              {token || !isToken ? <QuickAdd chain={chain} address={address} mode={token ? "token" : "wallet"} label={token ? "Add as token" : "Add as wallet"} primary={Boolean(token) || (balances?.sent ?? 0) > 0} /> : null}
              <a className="btn" href={explorerUrl(chain, address)} target="_blank" rel="noopener noreferrer"><T s={"Open in explorer ↗"} /></a>
            </div>
          </section>
        ))}
      </div>
      {!isToken ? <div className="flex flex-wrap gap-2 text-sm"><span className="text-muted"><T s={"Is it a token contract?"} /></span>{EVM_CHAINS.map((c) => <QuickAdd key={c} chain={c} address={address} mode="token" label={`Add as token (${CHAIN_NAME[c]})`} />)}</div> : null}
    </div>
  );
}
