import { ENTITY_KINDS } from "./relationships";
import { LABEL_CATEGORIES, type EntityLabelRecord, type LabelCategory } from "./entity-labels";
import type { BigHolder, HoldersData } from "./holders";
import type { Chain } from "./types";

/**
 * Telling exchanges and pools apart from other big holders, and naming them from what a source says about the address.
 * A name is a claim by its source, never a verified fact: every automatic label keeps its source and evidence, ranks below
 * anything a person adds, and can be renamed or removed.
 */
export const AUTO_LABEL_SOURCE = "smr-auto-holders";
export const MANUAL_LABEL_SOURCE = "manual-holders";

const INFRA = new Set<string>(ENTITY_KINDS);
export const isInfraCategory = (c: string | null | undefined): boolean => Boolean(c && INFRA.has(c));

/** Categories a person can pick when naming a holder. */
export const HOLDER_CATEGORIES = ["exchange", "lp", "router", "bridge", "treasury", "service", "team", "individual", "other"] as const satisfies readonly LabelCategory[];

const EXCHANGE = /binance|coinbase|okx|okex|kraken|bybit|kucoin|bitget|gate\.?io|\bhtx\b|huobi|mexc|crypto\.com|bitfinex|bitstamp|gemini|upbit|bithumb|bitmart|lbank|poloniex|exchange|hot wallet|cold wallet/i;
const BRIDGE = /bridge|wormhole|layerzero|stargate|portal/i;
const POOL = /uniswap|pancake|raydium|orca|meteora|sushi|curve|balancer|aerodrome|velodrome|camelot|trader joe|pumpswap|pump\.fun|\bpool\b|\bpair\b|\blp\b|\bamm\b|liquidity/i;
const LOCKER = /unicrypt|team\.?finance|pinksale|locker|\block(ed)?\b|vesting/i;

/** A source's text for an address → a category. Anything not recognised is "other": shown with its name, but not treated as infrastructure. */
export function categoryFromTag(tag: string): LabelCategory {
  if (EXCHANGE.test(tag)) return "exchange";
  if (BRIDGE.test(tag)) return "bridge";
  if (POOL.test(tag)) return "lp";
  if (LOCKER.test(tag)) return "service";
  return "other";
}

export interface PoolInfo { name: string; dex: string; pair: string }

export interface NamedLabel { label: string; category: LabelCategory | string; source: string; sourceId: string }
export type NameBasis = "saved" | "pool-address" | "source-tag";

export interface NamedHolder {
  holder: BigHolder;
  /** "infra": an exchange, pool or other infrastructure (or an unnamed contract). */
  group: "infra" | "holder";
  name: string | null;
  category: LabelCategory | string | null;
  basis: NameBasis | null;
  /** Where a saved name came from (so the page can say "named automatically" or "named by you"). */
  from: { source: string; sourceId: string } | null;
}

/**
 * Classifies one holder. Priority: a saved name (builtin, imported, automatic or the person's own) → the token's own pool
 * address (a DEX listing) → the source's tag. A contract with no name stays in the infrastructure group as unnamed.
 */
export function classifyHolder(h: BigHolder, ctx: { saved?: NamedLabel | null; pool?: PoolInfo | null }): NamedHolder {
  if (ctx.saved) {
    return { holder: h, group: isInfraCategory(ctx.saved.category) ? "infra" : "holder", name: ctx.saved.label, category: ctx.saved.category, basis: "saved", from: { source: ctx.saved.source, sourceId: ctx.saved.sourceId } };
  }
  if (ctx.pool) return { holder: h, group: "infra", name: ctx.pool.name, category: "lp", basis: "pool-address", from: null };
  if (h.tag) {
    const category = categoryFromTag(h.tag);
    return { holder: h, group: isInfraCategory(category) ? "infra" : "holder", name: h.tag, category, basis: "source-tag", from: null };
  }
  return { holder: h, group: h.kind === "contract" ? "infra" : "holder", name: null, category: null, basis: null, from: null };
}

/** All infrastructure rows, then the first `shown` other holders. `hidden` is how many others were left out. */
export function limitHolders(rows: readonly NamedHolder[], shown: number): { infra: NamedHolder[]; holders: NamedHolder[]; hidden: number } {
  const infra = rows.filter((r) => r.group === "infra");
  const others = rows.filter((r) => r.group === "holder");
  const n = Math.max(0, Math.floor(shown));
  return { infra, holders: others.slice(0, n), hidden: Math.max(0, others.length - n) };
}

/** Keeps the infrastructure and the first `shown` others, in the original order. Used before a read is saved. */
export function trimHolders(data: HoldersData, keep: readonly NamedHolder[], shown: number): HoldersData & { leftOut: number } {
  const { infra, holders } = limitHolders(keep, shown);
  const kept = new Set([...infra, ...holders].map((r) => r.holder.address));
  const list = data.holders.filter((h) => kept.has(h.address));
  return { ...data, holders: list, leftOut: data.holders.length - list.length };
}

const DEX_NAMES: Record<string, string> = { pancakeswap: "PancakeSwap", uniswap: "Uniswap", raydium: "Raydium", orca: "Orca", meteora: "Meteora", pumpswap: "PumpSwap", pumpfun: "Pump.fun", sushiswap: "SushiSwap", aerodrome: "Aerodrome", velodrome: "Velodrome", camelot: "Camelot" };
const cleanText = (s: string, max: number) => s.replace(/[\p{Cc}\p{Cf}]/gu, " ").replace(/\s+/g, " ").trim().slice(0, max);

/** "uniswap" + ["v3"] + "WETH" → "Uniswap v3 pool (WETH)". */
export function poolName(dexId: string, labels: readonly string[], quote: string): { name: string; dex: string } {
  const key = cleanText(dexId, 30).toLowerCase();
  const dex = DEX_NAMES[key] ?? (key ? key[0]!.toUpperCase() + key.slice(1) : "DEX");
  const version = labels.map((l) => cleanText(l, 8)).find((l) => /^v\d/i.test(l));
  const q = cleanText(quote, 12);
  return { dex, name: cleanText(`${dex}${version ? ` ${version}` : ""} pool${q ? ` (${q})` : ""}`, 80) };
}

/**
 * The label to save for a holder named from a source. Only named infrastructure is saved (a name found by a pool address,
 * or a source tag that reads as an exchange, pool, bridge or locker). The source class is the lowest, so a person's own
 * name always wins; confidence is high enough only for the stronger evidence to count as known infrastructure.
 */
export function autoLabelFor(chain: Chain, n: NamedHolder, pool: PoolInfo | null | undefined, token: string, now: Date): EntityLabelRecord | null {
  if (!n.name || n.group !== "infra" || (n.basis !== "pool-address" && n.basis !== "source-tag")) return null;
  const category = (LABEL_CATEGORIES as readonly string[]).includes(String(n.category)) ? (n.category as LabelCategory) : "other";
  const pool_ = n.basis === "pool-address";
  return {
    chain, address: n.holder.address, category, label: cleanText(n.name, 80), aliases: [], entityName: pool_ && pool ? pool.dex : null,
    sourceClass: "external", source: AUTO_LABEL_SOURCE, sourceId: n.basis, confidence: pool_ ? 0.8 : 0.65, observedAt: now.toISOString(),
    evidence: pool_ ? `DexScreener lists this address as the ${pool?.dex ?? "DEX"} pair of token ${token}.` : `The holder list source (GoPlus) tags this address "${cleanText(n.name, 60)}" in the holders of token ${token}.`,
    licenseNote: null, status: "active", updatedAt: now.toISOString(),
  };
}
