import {
  EVM_CHAINS, GRADE_TEXT, NATIVE_SYMBOL, SOL_MINT, exploreHref, explorerTxUrl, isEvmChain, judgeTrader,
  type Chain, type EvmChain, type Trade, type TokenIdentity,
} from "@smia/shared";
import { previewAddress, type WalletPreview } from "@/lib/address-preview";
import { getEvmBalances } from "@/lib/evm-read";
import { loadEvmTrades } from "@/lib/explore";
import { formatAmount, formatDateTime, formatSigned } from "@/lib/format";
import { getQuotes } from "@/lib/market";
import { getRuntimeConfig } from "@/lib/runtime-settings";
import { MultiChainBalanceList } from "./evm-panels";
import { ChainMark } from "./chain-tag";
import { ExploreLinks, namesFor } from "./explore-links";
import { ReadBar, type Here } from "./explore-parts";
import { TokenLabel } from "./token-label";
import { Badge } from "./ui";
import { T } from "./t";

const usd = (n: number) => `$${new Intl.NumberFormat("en-US", { notation: n >= 10_000 ? "compact" : "standard", maximumFractionDigits: 2 }).format(n)}`;

interface Row { mint: string; amount: number | null; valueUsd: number | null }

function Holdings({ here, rows, names, native, nativeUsd, total, hidden, note }: {
  here: Here; rows: Row[]; names: ReadonlyMap<string, TokenIdentity>; native: number | null; nativeUsd: number | null; total: number | null; hidden: number; note?: React.ReactNode;
}) {
  const coin = isEvmChain(here.chain) ? NATIVE_SYMBOL[here.chain] : "SOL";
  return (
    <section className="card card-pad space-y-2" aria-labelledby="xh-h">
      <h2 id="xh-h" className="font-semibold"><T s={"Token holdings"} /></h2>
      {total ? <p className="text-lg font-semibold tabular-nums">≈ {usd(total)} <span className="text-xs font-normal text-muted"><T s={"estimated from market prices"} /></span></p> : null}
      {native !== null ? <p className="font-semibold tabular-nums">{formatAmount(native)} {coin}{nativeUsd !== null ? ` · ${usd(nativeUsd)}` : ""}</p> : null}
      {rows.length ? (
        <ul className="max-h-[28rem] divide-y divide-line overflow-auto">
          {rows.map((r) => (
            <li key={r.mint} className="flex items-center justify-between gap-3 py-1.5">
              <TokenLabel chain={here.chain} mint={r.mint} tokens={names} href={exploreHref({ chain: here.chain, address: r.mint }, here.next)} />
              <span className="shrink-0 text-right text-sm tabular-nums">{r.amount === null ? "—" : formatAmount(r.amount, 2)}<span className="block text-[11px] text-muted">{r.valueUsd === null ? <T s={"no price"} /> : usd(r.valueUsd)}</span></span>
            </li>
          ))}
        </ul>
      ) : note ? null : <p className="text-sm text-muted"><T s={"No tokens were listed."} /></p>}
      {hidden > 0 ? <p className="text-xs text-muted">+{hidden} <T s={"more tokens not listed"} /></p> : null}
      {note}
      <p className="text-xs text-muted"><T s={"Token names are not verified; unsolicited spam tokens are common."} /></p>
    </section>
  );
}

function Trades({ here, trades, names, demo }: { here: Here; trades: readonly Trade[]; names: ReadonlyMap<string, TokenIdentity>; demo: boolean }) {
  const quote = (t: Trade) => (t.quoteKind === "NATIVE" && isEvmChain(here.chain) ? NATIVE_SYMBOL[here.chain] : t.quoteKind);
  if (!trades.length) return <p className="text-sm text-muted"><T s={"No recent swaps were recognised."} /></p>;
  return (
    <ul className="max-h-96 divide-y divide-line overflow-auto">
      {trades.map((t) => (
        <li key={`${t.signature}-${t.side}-${t.tokenMint}`} className="flex flex-wrap items-center gap-2 py-1.5 text-sm">
          <Badge tone={t.side === "buy" ? "good" : "warn"}>{t.side}</Badge>
          <TokenLabel chain={here.chain} mint={t.tokenMint} tokens={names} compact href={exploreHref({ chain: here.chain, address: t.tokenMint }, here.next)} />
          <span className="tabular-nums">{formatSigned(t.side === "buy" ? -t.quoteAmount : t.quoteAmount)} {quote(t)}</span>
          <span className="text-xs text-muted">{formatDateTime(t.blockTime)}</span>
          {demo ? null : <a className="text-xs underline" href={explorerTxUrl(here.chain, t.signature)} target="_blank" rel="noopener noreferrer">tx ↗</a>}
        </li>
      ))}
    </ul>
  );
}

async function SolanaWallet({ here }: { here: Here }) {
  // The same look that decided this is a wallet, so it is read once.
  const preview = await previewAddress(here.address);
  const w: WalletPreview | null = preview.kind === "wallet" ? preview : null;
  const mints = w ? [...w.holdings.map((h) => h.mint), ...w.trades.map((t) => t.tokenMint)] : [];
  const [names, quotes] = await Promise.all([namesFor("solana", mints), getQuotes([SOL_MINT, ...(w?.holdings.map((h) => h.mint) ?? [])], 30)]);
  const price = (m: string) => quotes.get(m)?.priceUsd ?? null;
  const rows: Row[] = (w?.holdings ?? []).map((h) => ({ mint: h.mint, amount: h.amount, valueUsd: h.amount === null || price(h.mint) === null ? null : h.amount * price(h.mint)! }))
    .sort((a, b) => (b.valueUsd ?? -1) - (a.valueUsd ?? -1));
  const solUsd = w?.sol == null || price(SOL_MINT) === null ? null : w.sol * price(SOL_MINT)!;
  const total = rows.reduce((n, r) => n + (r.valueUsd ?? 0), solUsd ?? 0);
  const notes = preview.kind === "token" ? [] : preview.notes;
  return (
    <>
      <Holdings here={here} rows={rows} names={names} native={w?.sol ?? null} nativeUsd={solUsd} total={total || null} hidden={Math.max(0, (w?.holdingCount ?? 0) - rows.length)}
        note={w ? undefined : <>{notes.map((n) => <p key={n} className="text-sm text-warn">{n}</p>)}</>} />
      <section className="card card-pad space-y-2">
        <h2 className="flex flex-wrap items-center gap-2 font-semibold"><T s={"Recent trades"} />{w?.record ? <Badge title={GRADE_TEXT[w.record.grade].help}><T s={GRADE_TEXT[w.record.grade].label} /></Badge> : null}</h2>
        <Trades here={here} trades={w?.trades ?? []} names={names} demo={Boolean(w?.demo)} />
        <p className="text-xs text-muted"><T s={"One page of recent swaps only."} /> <T s={"Opening a Solana wallet uses about 5 provider calls; going back within 5 minutes uses none."} /></p>
      </section>
    </>
  );
}

async function EvmWallet({ here, chain, show, again }: { here: Here; chain: EvmChain; show: boolean; again: boolean }) {
  const cfg = await getRuntimeConfig();
  const live = cfg.mode === "live";
  // Every EVM chain is read at once: the person sees one portfolio, not one chain at a time.
  const [all, stored] = await Promise.all([
    Promise.all(EVM_CHAINS.map(async (c) => ({ chain: c, balances: live ? await getEvmBalances(c, here.address) : null }))),
    loadEvmTrades(chain, here.address, { read: show, again }),
  ]);
  const trades = stored?.data.trades ?? [];
  const names = await namesFor(chain, trades.map((t) => t.tokenMint));
  const record = trades.length ? judgeTrader(trades) : null;
  return (
    <>
      <section className="card card-pad xl:col-span-2" aria-label="Portfolio">
        {all.some((r) => r.balances) ? <MultiChainBalanceList results={all} address={here.address} trail={here.trail} activeChain={chain} />
          : <p className="text-sm text-muted"><T s={"Balances were not read: no live provider, or today’s budget is used up."} /></p>}
      </section>
      <section className="card card-pad space-y-2">
        <h2 className="flex flex-wrap items-center gap-2 font-semibold"><ChainMark chain={chain} size={16} /><T s={"Recent trades"} />{record ? <Badge title={GRADE_TEXT[record.grade].help}><T s={GRADE_TEXT[record.grade].label} /></Badge> : null}</h2>
        {stored ? (
          <>
            <Trades here={here} trades={trades} names={names} demo={cfg.mode === "demo"} />
            {stored.data.truncated ? <p className="text-xs text-muted"><T s={"Older transfers were not read."} /></p> : null}
            <ReadBar stored={stored} here={here} flag="trades" />
          </>
        ) : (
          <>
            {show || again ? <p className="text-sm text-warn"><T s={"Not available: it needs live mode, the chain’s data key and remaining daily budget."} /></p> : null}
            <a className="btn" href={exploreHref(here, here.trail, { trades: "1" })}><T s={"Show recent trades"} /></a>
            <p className="text-xs text-muted"><T s={"Reads one page of transfers each way: up to about 25 provider calls."} /></p>
          </>
        )}
      </section>
    </>
  );
}

export async function ExploreWallet({ here, flags }: { here: Here; flags: Record<string, string> }) {
  const chain: Chain = here.chain;
  return (
    <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2 [&>*]:min-w-0">
      {isEvmChain(chain)
        ? <EvmWallet here={here} chain={chain} show={flags.trades === "1"} again={flags.trades === "again"} />
        : <div className="space-y-4 xl:col-span-2"><SolanaWallet here={here} /></div>}
      <ExploreLinks here={here} show={flags.links === "1"} again={flags.links === "again"} />
    </div>
  );
}

