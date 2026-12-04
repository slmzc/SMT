import {
  MARKET_SOURCE_NAMES, exploreHref, isEvmChain, isInfraCategory, shortAddress, utcDay, verifiedCoin,
  type BuyerRef, type Chain, type EvmChain,
} from "@smia/shared";
import { cache, type ReactNode } from "react";
import { previewAddress } from "@/lib/address-preview";
import { loadEvmLaunch, loadEvmRisk, loadGoPlus } from "@/lib/evm-intel";
import { getEvmSupply } from "@/lib/evm-read";
import { loadOrRead, storedResult } from "@/lib/evm-snapshot";
import { isLive, readAsk } from "@/lib/auto-read";
import { loadCrossChain } from "@/lib/cross-chain";
import { getListLimits, savedNames } from "@/lib/holder-names";
import { loadHolders } from "@/lib/holders";
import { describeAddresses, loadSolanaBuyers } from "@/lib/explore";
import { formatAmount, formatDateTime, formatSupply } from "@/lib/format";
import { logger } from "@/lib/logger";
import { FallbackMarketProvider, pairSource } from "@/lib/market-fallback";
import { getMarketSwitches } from "@/lib/market-switches";
import { HELIUS, leaseHelius } from "@/lib/provider-budget";
import { getRepository } from "@/lib/repository";
import { getRuntimeConfig } from "@/lib/runtime-settings";
import { SolanaTokenRiskProvider } from "@/lib/token-risk";
import { PreviewCard } from "./address-preview";
import { LiveLinks } from "./live-links";
import { Defer, LiveRegion } from "./live-region";
import { BigHolders } from "./big-holders";
import { CrossChain } from "./cross-chain";
import { ReadBar, type Here } from "./explore-parts";
import { Badge } from "./ui";
import { T } from "./t";

const money = (n: number | null | undefined) => (n === null || n === undefined ? "—" : `$${new Intl.NumberFormat("en-US", { notation: n >= 1000 ? "compact" : "standard", maximumSignificantDigits: 4 }).format(n)}`);
const NOT_AVAILABLE = "Not available: it needs live mode, the chain’s data key and remaining daily budget.";

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-line px-3 py-2">
      <div className="text-[11px] font-semibold uppercase text-muted"><T s={label} /></div>
      <div className="font-semibold tabular-nums">{value}</div>
    </div>
  );
}

const Ask = ({ here, flag, label, cost }: { here: Here; flag: string; label: string; cost: string }) => (
  <div className="space-y-1">
    <a className="btn" data-live href={exploreHref(here, here.trail, { as: "token", [flag]: "1" })}><T s={label} /></a>
    <p className="text-xs text-muted"><T s={cost} /></p>
  </div>
);

async function BuyerList({ here, rows, holders }: { here: Here; rows: { address: string; text: string }[]; holders: Record<string, number | null> }) {
  const [info, names, limits] = await Promise.all([describeAddresses(here.chain, rows.map((r) => r.address)), savedNames(here.chain, rows.map((r) => r.address)), getListLimits()]);
  const infra = rows.filter((r) => isInfraCategory(names.get(r.address)?.category));
  const others = rows.filter((r) => !isInfraCategory(names.get(r.address)?.category));
  const shown = others.slice(0, limits.buyers);
  const line = (r: { address: string; text: string }, i: number) => {
    const known = info.get(r.address);
    const name = names.get(r.address)?.label ?? known?.saved?.displayLabel ?? known?.entity?.label ?? null;
    return (
      <li key={r.address} className="flex flex-wrap items-center gap-2 py-1.5">
        <span className="w-6 shrink-0 text-right text-xs text-muted">{i + 1}</span>
        <a className="font-semibold hover:text-accent hover:underline" title={r.address} href={exploreHref({ chain: here.chain, address: r.address }, here.next)}>{name ?? <span className="font-mono">{shortAddress(r.address, 6, 6)}</span>}</a>
        {known?.saved ? <Badge tone="accent"><T s={"saved"} /></Badge> : null}
        {r.address in holders ? <Badge tone="accent"><T s={"big holder"} />{holders[r.address] === null ? "" : ` ${holders[r.address]}%`}</Badge> : null}
        <span className="text-xs text-muted">{r.text}</span>
      </li>
    );
  };
  return (
    <div className="space-y-2">
      {infra.length ? (
        <div>
          <h3 className="text-xs font-semibold uppercase text-muted"><T s={"Exchanges and pools"} /> ({infra.length})</h3>
          <ol className="divide-y divide-line text-sm">{infra.map(line)}</ol>
        </div>
      ) : null}
      <ol className="max-h-[28rem] divide-y divide-line overflow-auto text-sm">{shown.map(line)}</ol>
      {others.length > shown.length ? <p className="text-xs text-muted"><T s={"Other early buyers left out because of the limit in Settings"} />: {others.length - shown.length}</p> : null}
    </div>
  );
}

async function EvmBuyers({ here, show, again, stored, holders }: { here: Here; show: boolean; again: boolean; stored: Awaited<ReturnType<typeof loadEvmLaunch>>; holders: Record<string, number | null> }) {
  if (!stored) return <>{show || again ? <p className="text-sm text-warn"><T s={NOT_AVAILABLE} /></p> : null}<Ask here={here} flag="buyers" label="Find early buyers" cost="Reads the token's first transfers; uses up to about 35 calls of today's budget." /></>;
  return (
    <>
      {stored.data.buyers.length
        ? <BuyerList holders={holders} here={here} rows={stored.data.buyers.map((b) => ({ address: b.address, text: `${formatAmount(b.amount, 2)}${b.at ? ` · ${formatDateTime(b.at)}` : ""}` }))} />
        : <p className="text-sm text-muted"><T s={"No early buyers could be identified in what was read."} /></p>}
      {stored.data.poolGuessed ? <p className="text-xs text-warn"><T s={"The market address was inferred from the transfers, so this list can be wrong."} /></p> : null}
      <ReadBar stored={stored} here={here} flag="buyers" />
    </>
  );
}

async function SolanaBuyers({ here, show, again, stored, holders }: { here: Here; show: boolean; again: boolean; stored: Awaited<ReturnType<typeof loadSolanaBuyers>>; holders: Record<string, number | null> }) {
  if (!stored) return <>{show || again ? <p className="text-sm text-warn"><T s={NOT_AVAILABLE} /></p> : null}<Ask here={here} flag="buyers" label="Find early buyers" cost="Reads the token's first transactions: 2 provider calls." /></>;
  return (
    <>
      {!stored.data.launchReached ? <p className="text-xs text-warn"><T s={"The launch was not reached: these are only the earliest buyers seen."} /></p> : null}
      {stored.data.buyers.length
        ? <BuyerList holders={holders} here={here} rows={stored.data.buyers.map((b) => ({ address: b.address, text: `${b.paid !== null && b.paidIn !== "OTHER" ? `${formatAmount(b.paid)} ${b.paidIn} · ` : ""}${formatDateTime(b.at)}` }))} />
        : <p className="text-sm text-muted"><T s={"No early buyers could be identified in what was read."} /></p>}
      <ReadBar stored={stored} here={here} flag="buyers" />
    </>
  );
}

async function EvmRisk({ here, chain, show }: { here: Here; chain: EvmChain; show: boolean }) {
  const goplusOn = (await getMarketSwitches()).goplus;
  // Stored answers cost nothing, so they show without being asked for.
  const risk = show ? await loadEvmRisk(chain, here.address) : await storedResult<NonNullable<Awaited<ReturnType<typeof loadEvmRisk>>>["data"]>("evm_risk", chain, here.address);
  const goplus = !goplusOn ? null : show ? await loadGoPlus(chain, here.address) : await storedResult<NonNullable<Awaited<ReturnType<typeof loadGoPlus>>>["data"]>("goplus", chain, here.address);
  if (!risk && !goplus) return <>{show ? <p className="text-sm text-warn"><T s={NOT_AVAILABLE} /></p> : null}<Ask here={here} flag="risk" label="Check risks" cost="About 3 provider calls, plus one GoPlus request." /></>;
  const flag = (label: string, warn: boolean, value: string) => <li key={label} className="flex justify-between gap-3"><span><T s={label} /></span><Badge tone={warn ? "warn" : "neutral"}><T s={value} /></Badge></li>;
  const yes = (v: boolean | null) => (v === null ? "unknown" : v ? "yes" : "no");
  return (
    <ul className="space-y-1 text-sm">
      {risk ? [
        flag("Owner still has control", risk.data.owner === "held", risk.data.owner === "held" ? "yes" : risk.data.owner === "renounced" ? "renounced" : "no owner function"),
        flag("Upgradeable proxy", risk.data.proxy, risk.data.proxy ? "yes" : "not seen"),
        flag("Mint function", risk.data.canMint, risk.data.canMint ? "present" : "not seen"),
        flag("Pause function", risk.data.canPause, risk.data.canPause ? "present" : "not seen"),
      ] : null}
      {goplus ? [flag("Honeypot", goplus.data.honeypot === true, yes(goplus.data.honeypot)), flag("Cannot sell all", goplus.data.cannotSellAll === true, yes(goplus.data.cannotSellAll))] : null}
    </ul>
  );
}

async function readSolanaRisk(mint: string) {
  const cfg = await getRuntimeConfig();
  if (cfg.mode !== "live") return null;
  const repo = await getRepository();
  const lease = cfg.heliusKey ? await leaseHelius(2, "manual") : null;
  try {
    if (lease && lease.granted < 2) return null;
    if (lease) await lease.wallets(repo).addProviderUsage(HELIUS, utcDay(new Date()), 2);
    return await new SolanaTokenRiskProvider(cfg.heliusKey).fetchRisk("solana", mint);
  } catch (e) {
    logger.warn("explore: token checks unavailable", { error: e instanceof Error ? e.message : "error" });
    return null;
  } finally {
    await lease?.release();
  }
}

type SolanaRiskData = NonNullable<Awaited<ReturnType<typeof readSolanaRisk>>>;

/** Kept like the other reads: asked once, then free to open again. */
async function solanaRisk(mint: string, o: { read: boolean; again: boolean }) {
  const cfg = await getRuntimeConfig();
  if (cfg.mode === "demo") return null;
  if (!o.read) return (await storedResult<SolanaRiskData>("sol_risk", "solana", mint))?.data ?? null;
  return (await loadOrRead<SolanaRiskData>("sol_risk", "solana", mint, () => readSolanaRisk(mint), o.again))?.data ?? null;
}

async function SolanaRisk({ here, show, again }: { here: Here; show: boolean; again: boolean }) {
  const r = await solanaRisk(here.address, { read: show, again });
  if (!r) return <>{show ? <p className="text-sm text-warn"><T s={NOT_AVAILABLE} /></p> : null}<Ask here={here} flag="risk" label="Check risks" cost="2 provider calls." /></>;
  const row = (label: string, warn: boolean, value: string) => <li className="flex justify-between gap-3"><span><T s={label} /></span><Badge tone={warn ? "warn" : "neutral"}>{value}</Badge></li>;
  const pct = (n: number | null) => (n === null ? "—" : `${n}%`);
  return (
    <ul className="space-y-1 text-sm">
      {row("Mint authority", r.mintAuthority === "active", r.mintAuthority)}
      {row("Freeze authority", r.freezeAuthority === "active", r.freezeAuthority)}
      {row("Largest account", (r.top1HolderPct ?? 0) > 20, pct(r.top1HolderPct))}
      {row("Ten largest accounts", (r.top10HolderPct ?? 0) > 50, pct(r.top10HolderPct))}
    </ul>
  );
}

async function EvmFacts({ here, chain }: { here: Here; chain: EvmChain }) {
  const live = (await getRuntimeConfig()).mode === "live";
  const pair = live ? await new FallbackMarketProvider().fetchPair(chain, here.address).catch(() => null) : null;
  const supply = live ? await getEvmSupply(chain, here.address) : null;
  const isBase = pair?.baseToken?.address?.toLowerCase() === here.address;
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        <Fact label="Price" value={money(isBase && pair?.priceUsd ? Number(pair.priceUsd) : null)} />
        <Fact label="Market cap" value={money(isBase ? pair?.marketCap : null)} />
        <Fact label="Liquidity" value={money(pair?.liquidity?.usd)} />
        <Fact label="24h volume" value={money(pair?.volume?.h24)} />
        <Fact label="Total supply" value={supply ? formatSupply(supply.supply) : "—"} />
      </div>
      {pair ? <p className="text-xs text-muted"><T s={"Source"} />: {MARKET_SOURCE_NAMES[pairSource(pair)]}</p> : <p className="text-sm text-muted"><T s={live ? "No market was found for this token." : "Demo mode: no live provider is connected, so nothing is looked up."} /></p>}
    </div>
  );
}

const ask = cache(readAsk);
const buyersOf = cache(async (chain: Chain, address: string, read: boolean, again: boolean) => (isEvmChain(chain)
  ? loadEvmLaunch(chain, address, { read, again })
  : loadSolanaBuyers(address, { read, again })));
const holdersOf = cache(async (chain: Chain, address: string, read: boolean, again: boolean, seed: string) => loadHolders(chain, address, { read, again, seed: seed ? seed.split(",") : [] }));
const crossOf = cache(async (chain: Chain, address: string, read: boolean, again: boolean) => loadCrossChain(chain, address, { read, again }));

type Flags = Record<string, string>;
const refsOf = (buyers: Awaited<ReturnType<typeof buyersOf>>): BuyerRef[] => (buyers
  ? ("launchReached" in buyers.data ? buyers.data.buyers.map((b, i) => ({ address: b.address, rank: i + 1 })) : buyers.data.buyers.map((b) => ({ address: b.address, rank: b.rank })))
  : []);

/** Early buyers and big holders are read together so the two lists can mark each other. */
async function both(here: Here, flags: Flags) {
  const b = await ask(flags, "buyers", `${here.chain}|${here.address}`);
  const buyers = await buyersOf(here.chain, here.address, b.read, b.again);
  const refs = refsOf(buyers);
  const h = await ask(flags, "holders", `${here.chain}|${here.address}`);
  const holdersStored = await holdersOf(here.chain, here.address, h.read, h.again, refs.map((r) => r.address).join(","));
  return { b, h, buyers, refs, holdersStored };
}

const Card = ({ id, title, children }: { id: string; title: string; children: ReactNode }) => (
  <section className="card card-pad space-y-2" aria-labelledby={id}><h2 id={id} className="font-semibold"><T s={title} /></h2>{children}</section>
);

async function CrossSection({ here, flags }: { here: Here; flags: Flags }) {
  const a = await ask(flags, "cross", `${here.chain}|${here.address}`);
  const stored = await crossOf(here.chain, here.address, a.read, a.again);
  return <CrossChain chain={here.chain} stored={stored} asked={a.read} trail={here.next}
    readHref={exploreHref(here, here.trail, { as: "token", cross: "1" })} againHref={exploreHref(here, here.trail, { as: "token", cross: "again" })} />;
}

async function BuyersSection({ here, flags }: { here: Here; flags: Flags }) {
  const { b, buyers, holdersStored } = await both(here, flags);
  const holders = Object.fromEntries((holdersStored?.data.holders ?? []).map((h) => [h.address, h.pct]));
  const props = { here, holders, show: b.read, again: b.again };
  return (
    <Card id="xb-h" title="Early buyers">
      {isEvmChain(here.chain) ? <EvmBuyers {...props} stored={buyers as Awaited<ReturnType<typeof loadEvmLaunch>>} /> : <SolanaBuyers {...props} stored={buyers as Awaited<ReturnType<typeof loadSolanaBuyers>>} />}
    </Card>
  );
}

async function RiskSection({ here, flags }: { here: Here; flags: Flags }) {
  const r = await ask(flags, "risk", `${here.chain}|${here.address}`);
  return (
    <Card id="xr-h" title="Risk checks">
      {isEvmChain(here.chain) ? <EvmRisk here={here} chain={here.chain} show={r.read} /> : <SolanaRisk here={here} show={r.read} again={r.again} />}
      <p className="text-xs text-muted"><T s={"These checks are not a safety verdict."} /></p>
    </Card>
  );
}

async function HoldersSection({ here, flags }: { here: Here; flags: Flags }) {
  const { h, refs, holdersStored } = await both(here, flags);
  return (
    <BigHolders chain={here.chain} stored={holdersStored} asked={h.read} buyers={refs} trail={here.next}
      readHref={exploreHref(here, here.trail, { as: "token", holders: "1" })} againHref={exploreHref(here, here.trail, { as: "token", holders: "again" })} />
  );
}

export async function ExploreToken({ here, flags }: { here: Here; flags: Flags }) {
  const chain = here.chain;
  const coin = verifiedCoin(chain, here.address);
  const solanaPreview = chain === "solana" ? await previewAddress(here.address) : null;
  const live = isLive(flags);
  return (
    <div className="space-y-4">
      <LiveLinks />
      <section className="card card-pad">
        {isEvmChain(chain) ? <EvmFacts here={here} chain={chain} /> : <PreviewCard preview={solanaPreview!} tokens={new Map()} />}
      </section>
      <LiveRegion id="reads" className="space-y-4">
        <Defer live={live} title="Other networks"><CrossSection here={here} flags={flags} /></Defer>
        {coin ? <p className="text-sm text-muted"><T s={"This is a verified coin, used as money. Its earliest buyers say nothing useful, so they are not read."} /></p> : (
          <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2 [&>*]:min-w-0">
            <Defer live={live} title="Early buyers"><BuyersSection here={here} flags={flags} /></Defer>
            <Defer live={live} title="Risk checks"><RiskSection here={here} flags={flags} /></Defer>
            <div className="xl:col-span-2"><Defer live={live} title="Big holders"><HoldersSection here={here} flags={flags} /></Defer></div>
          </div>
        )}
      </LiveRegion>
    </div>
  );
}
