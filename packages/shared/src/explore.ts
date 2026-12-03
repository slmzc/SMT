import { EVM_NATIVE } from "./evm";
import { SOL_MINT } from "./analytics";
import { isValidAddress, normalizeAddress } from "./address";
import type { Transfer } from "./helius-transfers";
import { CHAINS, type Chain } from "./types";
import { verifiedCoin } from "./verified-coins";

/** Pure logic of the Explore pages: where you came from, and who a wallet moved money or tokens with. */
export interface ExploreRef { chain: Chain; address: string }

export const TRAIL_MAX = 8;
const same = (a: ExploreRef, b: ExploreRef) => a.chain === b.chain && a.address === b.address;

/** "chain:address,chain:address". Anything that is not a valid pair is dropped: it comes from the URL. */
export function parseTrail(raw: unknown): ExploreRef[] {
  if (typeof raw !== "string") return [];
  return raw.slice(0, 600).split(",").flatMap((part) => {
    const [chain, address = ""] = part.split(":");
    const c = CHAINS.find((x) => x === chain);
    return c && isValidAddress(c, address) ? [{ chain: c, address: normalizeAddress(c, address) }] : [];
  }).slice(-TRAIL_MAX);
}

/** The path including `current`. Going back to an earlier stop cuts the path there instead of looping. */
export function trailWith(trail: readonly ExploreRef[], current: ExploreRef): ExploreRef[] {
  const at = trail.findIndex((r) => same(r, current));
  return [...(at < 0 ? trail : trail.slice(0, at)), current].slice(-TRAIL_MAX);
}

export function exploreHref(ref: { chain?: string; address: string }, trail: readonly ExploreRef[] = [], extra: Record<string, string> = {}): string {
  const q = new URLSearchParams({ q: ref.address, ...(ref.chain ? { chain: ref.chain } : {}), ...extra });
  if (trail.length) q.set("trail", trail.map((r) => `${r.chain}:${r.address}`).join(","));
  return `/explore?${q}`;
}

export interface LinkCoin { mint: string; in: number; out: number }
export interface LinkedAddress {
  address: string;
  /** The chain coin received from / sent to this address. */
  coinIn: number;
  coinOut: number;
  /** Verified coins moved. */
  coins: LinkCoin[];
  /** Other tokens moved (first five). Anyone can send an unwanted token, so these alone prove little. */
  tokens: string[];
  transactions: number;
  lastAt: string;
  /** Only tiny coin amounts and nothing else: typical of address-poisoning spam. */
  dust: boolean;
}

const DUST = 0.001;
const isCoin = (mint: string) => mint === SOL_MINT || mint === EVM_NATIVE;

/** Everyone one wallet sent to or received from, in the given transfers. Observed movements only: no ownership claim. */
export function linkedAddresses(chain: Chain, wallet: string, transfers: readonly Transfer[], limit = 30): LinkedAddress[] {
  const by = new Map<string, LinkedAddress & { seen: Set<string> }>();
  for (const t of transfers) {
    const out = t.from === wallet;
    if (out === (t.to === wallet) || !(t.amount > 0)) continue;
    const other = out ? t.to : t.from;
    const p = by.get(other) ?? { address: other, coinIn: 0, coinOut: 0, coins: [], tokens: [], transactions: 0, lastAt: t.blockTime, dust: false, seen: new Set<string>() };
    p.seen.add(t.signature);
    if (t.blockTime > p.lastAt) p.lastAt = t.blockTime;
    if (isCoin(t.mint)) {
      if (out) p.coinOut += t.amount;
      else p.coinIn += t.amount;
    } else if (verifiedCoin(chain, t.mint)) {
      let c = p.coins.find((x) => x.mint === t.mint);
      if (!c) p.coins.push((c = { mint: t.mint, in: 0, out: 0 }));
      if (out) c.out += t.amount;
      else c.in += t.amount;
    } else if (!p.tokens.includes(t.mint) && p.tokens.length < 5) p.tokens.push(t.mint);
    by.set(other, p);
  }
  return [...by.values()]
    .map(({ seen, ...p }) => ({ ...p, transactions: seen.size, dust: !p.tokens.length && !p.coins.length && p.coinIn + p.coinOut < DUST }))
    // Real money first, token-only links next, dust last.
    .sort((a, b) => Number(a.dust) - Number(b.dust) || b.coinIn + b.coinOut - (a.coinIn + a.coinOut) || b.coins.length - a.coins.length || b.transactions - a.transactions)
    .slice(0, limit);
}

/** One movement into or out of the explored wallet, as observed. */
export interface HistoryEntry { signature: string; at: string; out: boolean; other: string; mint: string; amount: number }
export const HISTORY_KEPT = 100;

/** The chain's own coin or a verified contract. Anything else is only a token that calls itself something. */
export const isKnownCoin = (chain: Chain, mint: string) => isCoin(mint) || Boolean(verifiedCoin(chain, mint));

/**
 * Newest movements first. Known coins and other tokens are limited separately, so a flood of unwanted tokens cannot
 * push the money movements out of the list.
 */
export function transferHistory(chain: Chain, wallet: string, transfers: readonly Transfer[], limit = HISTORY_KEPT): HistoryEntry[] {
  const rows = transfers
    .filter((t) => (t.from === wallet) !== (t.to === wallet) && t.amount > 0)
    .map((t) => ({ signature: t.signature, at: t.blockTime, out: t.from === wallet, other: t.from === wallet ? t.to : t.from, mint: t.mint, amount: t.amount }))
    .sort((a, b) => b.at.localeCompare(a.at));
  const known = rows.filter((r) => isKnownCoin(chain, r.mint)).slice(0, limit);
  const rest = rows.filter((r) => !isKnownCoin(chain, r.mint)).slice(0, limit);
  return [...known, ...rest].sort((a, b) => b.at.localeCompare(a.at));
}
