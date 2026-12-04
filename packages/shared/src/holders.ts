import { isValidAddress, normalizeAddress } from "./address";
import type { Chain } from "./types";

/**
 * The biggest holders of one token, as observed at one moment. Balances move, so every list carries its read time.
 * A big holder is not a smart or related wallet: pools, vaults, exchanges and the team's own wallets hold a lot too.
 */
export type HolderKind = "wallet" | "contract" | "unknown";
export interface BigHolder {
  /** The owner (Solana) or the holding address (EVM). */
  address: string;
  amount: number | null;
  /** Percent of total supply, 0-100. */
  pct: number | null;
  kind: HolderKind;
  /** Reported as locked (EVM, GoPlus). */
  locked: boolean;
  /** A label the source gave (for example a pool or exchange name). Not verified. */
  tag: string | null;
  /** Token accounts of this owner among the largest ones (Solana). */
  accounts: number;
}
export interface HoldersData {
  holders: BigHolder[];
  source: "solana-rpc" | "goplus";
  /** How many holders the token has overall, when the source says. */
  totalHolders: number | null;
  /** Share held by the listed holders. */
  listedPct: number | null;
  /** Holders read but not kept because the "other holders shown" setting was lower. */
  leftOut?: number;
}

const toPct = (part: bigint, total: bigint) => Number((part * 10000n) / total) / 100;
const sum = (rows: readonly BigHolder[]) => {
  const known = rows.filter((r) => r.pct !== null);
  return known.length === rows.length && rows.length ? Math.round(known.reduce((n, r) => n + r.pct!, 0) * 100) / 100 : null;
};

/** What an owner account turned out to be on Solana. */
export type OwnerProgram = "system" | "program" | "missing";

export interface SolanaHolderInput {
  /** `getTokenLargestAccounts` rows. */
  largest: readonly { address: string; amount: string; decimals: number }[];
  /** Owner of each largest token account, same order; null when it could not be read. */
  owners: readonly (string | null)[];
  /** For each owner: owned by the system program (a normal wallet), by another program, or not found. */
  ownerProgram: ReadonlyMap<string, OwnerProgram>;
  supply: string | null;
  /** Names the app already knows for addresses (exchanges, pools, bridges). */
  entityLabel?: (owner: string) => string | null;
}

export function solanaHolders(input: SolanaHolderInput, limit = 20): HoldersData {
  const total = input.supply && /^\d+$/.test(input.supply) && BigInt(input.supply) > 0n ? BigInt(input.supply) : null;
  const by = new Map<string, { raw: bigint; accounts: number; decimals: number }>();
  input.largest.forEach((row, i) => {
    const owner = input.owners[i];
    // A token account whose owner is unknown stands for itself, so it is not hidden.
    const key = owner ?? row.address;
    if (!/^\d+$/.test(row.amount)) return;
    const cur = by.get(key) ?? { raw: 0n, accounts: 0, decimals: row.decimals };
    cur.raw += BigInt(row.amount);
    cur.accounts++;
    by.set(key, cur);
  });
  const holders = [...by.entries()]
    .filter(([, v]) => v.raw > 0n)
    .sort((a, b) => (a[1].raw < b[1].raw ? 1 : a[1].raw > b[1].raw ? -1 : 0))
    .slice(0, limit)
    .map(([address, v]): BigHolder => {
      const program = input.ownerProgram.get(address);
      return {
        address,
        amount: Number(v.raw) / 10 ** v.decimals,
        pct: total ? toPct(v.raw, total) : null,
        kind: program === "system" ? "wallet" : program === "program" ? "contract" : "unknown",
        locked: false,
        tag: input.entityLabel?.(address) ?? null,
        accounts: v.accounts,
      };
    });
  return { holders, source: "solana-rpc", totalHolders: null, listedPct: sum(holders) };
}

const clean = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.replace(/[\p{Cc}\p{Cf}]/gu, " ").trim().slice(0, max) : null);
const num = (v: unknown) => { const n = typeof v === "string" || typeof v === "number" ? Number(v) : NaN; return Number.isFinite(n) && n >= 0 ? n : null; };

/** GoPlus `token_security` → its `holders` list (the ten largest). */
export function parseGoPlusHolders(chain: Chain, body: unknown, token: string): HoldersData | null {
  const b = body as { code?: unknown; result?: Record<string, Record<string, unknown>> };
  if (Number(b?.code) !== 1 || !b.result) return null;
  const r = Object.entries(b.result).find(([a]) => a.toLowerCase() === token.toLowerCase())?.[1];
  const list = r?.holders;
  if (!Array.isArray(list)) return null;
  const holders: BigHolder[] = [];
  for (const row of list) {
    const h = (row ?? {}) as Record<string, unknown>;
    if (typeof h.address !== "string" || !isValidAddress(chain, h.address)) continue;
    const fraction = num(h.percent);
    holders.push({
      address: normalizeAddress(chain, h.address),
      amount: num(h.balance),
      pct: fraction === null ? null : Math.round(fraction * 10000) / 100,
      kind: h.is_contract === 1 || h.is_contract === "1" ? "contract" : h.is_contract === 0 || h.is_contract === "0" ? "wallet" : "unknown",
      locked: h.is_locked === 1 || h.is_locked === "1",
      tag: clean(h.tag, 40),
      accounts: 1,
    });
  }
  holders.sort((a, b) => (b.pct ?? -1) - (a.pct ?? -1));
  return holders.length ? { holders, source: "goplus", totalHolders: num(r?.holder_count), listedPct: sum(holders) } : null;
}

export interface BuyerRef { address: string; rank: number | null }
export interface HolderMatch { address: string; rank: number | null; pct: number | null }

/**
 * Early buyers that still appear among the big holders. Both lists are observed; a match says that the address bought
 * early and is still large, not why.
 */
export function matchEarlyBuyers(holders: readonly BigHolder[], buyers: readonly BuyerRef[]): { matches: HolderMatch[]; heldPct: number | null } {
  const rank = new Map(buyers.map((b) => [b.address, b.rank] as const));
  const matches = holders.filter((h) => rank.has(h.address)).map((h) => ({ address: h.address, rank: rank.get(h.address) ?? null, pct: h.pct }));
  const known = matches.filter((m) => m.pct !== null);
  return { matches, heldPct: known.length === matches.length && matches.length ? Math.round(known.reduce((n, m) => n + m.pct!, 0) * 100) / 100 : null };
}
