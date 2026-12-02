/**
 * Pure EVM analysis over token / coin transfers. Everything here is CALCULATED or INFERRED from transfers; none of it
 * proves who controls an address.
 */
import type { EvmTransfer } from "./evm";

const ZERO = "0x0000000000000000000000000000000000000000";
const DEAD = "0x000000000000000000000000000000000000dead";

export interface EvmBuyer { rank: number; address: string; hash: string; block: number; at: string | null; amount: number }
export interface EvmLaunch {
  buyers: EvmBuyer[];
  /** First receiver of newly minted supply: often the deployer or the pool, never proof of the creator. */
  firstMintTo: string | null;
  /** Addresses treated as the market. */
  pools: string[];
  /** True when the pool was guessed from the transfers instead of coming from a market listing. */
  poolGuessed: boolean;
}

/**
 * Buyers = addresses whose token balance rises in a transaction that moves the token out of a pool. Routers pass the
 * token on, net to zero and are not counted. `transfers` must be one token's transfers, oldest first.
 */
export function evmEarlyBuyers(transfers: readonly EvmTransfer[], opts: { token: string; pool?: string | null; limit?: number }): EvmLaunch {
  const token = opts.token.toLowerCase();
  const skip = new Set([ZERO, DEAD, token]);
  const firstMintTo = transfers.find((t) => t.from === ZERO)?.to ?? null;
  const listed = opts.pool && /^0x[0-9a-fA-F]{40}$/.test(opts.pool) ? opts.pool.toLowerCase() : null;
  let pool = listed && transfers.some((t) => t.from === listed) ? listed : null;
  let poolGuessed = false;
  if (!pool) {
    const receivers = new Map<string, Set<string>>();
    for (const t of transfers) if (!skip.has(t.from)) receivers.set(t.from, (receivers.get(t.from) ?? new Set()).add(t.to));
    const top = [...receivers].sort((a, b) => b[1].size - a[1].size)[0];
    // Fewer than three receivers is not enough to call something a market.
    if (top && top[1].size >= 3) { pool = top[0]; poolGuessed = true; }
  }
  if (!pool) return { buyers: [], firstMintTo, pools: [], poolGuessed: false };

  const txs = new Map<string, EvmTransfer[]>();
  for (const t of transfers) txs.set(t.hash, [...(txs.get(t.hash) ?? []), t]);
  const buyers: EvmBuyer[] = [];
  const seen = new Set<string>();
  const limit = opts.limit ?? 30;
  for (const [hash, list] of txs) {
    if (buyers.length >= limit) break;
    if (!list.some((t) => t.from === pool)) continue;
    const net = new Map<string, number>();
    for (const t of list) {
      net.set(t.to, (net.get(t.to) ?? 0) + t.amount);
      net.set(t.from, (net.get(t.from) ?? 0) - t.amount);
    }
    // The largest gain is the buyer; smaller ones are usually fee receivers of taxed tokens.
    const best = [...net].filter(([a, v]) => v > 0 && a !== pool && !skip.has(a)).sort((a, b) => b[1] - a[1])[0];
    if (!best || seen.has(best[0])) continue;
    seen.add(best[0]);
    buyers.push({ rank: buyers.length + 1, address: best[0], hash, block: list[0]!.block, at: list[0]!.at, amount: best[1] });
  }
  return { buyers, firstMintTo, pools: [pool], poolGuessed };
}

/** Wallets whose first incoming coin came from the same sender. A shared exchange wallet produces this too. */
export function sharedFunders(funderOf: ReadonlyMap<string, string>): { funder: string; wallets: string[] }[] {
  const by = new Map<string, string[]>();
  for (const [wallet, funder] of funderOf) by.set(funder, [...(by.get(funder) ?? []), wallet]);
  return [...by].filter(([, w]) => w.length >= 2).map(([funder, wallets]) => ({ funder, wallets })).sort((a, b) => b.wallets.length - a.wallets.length);
}

export interface EvmParty { address: string; out: number; in: number; count: number }

/** Native-coin counterparties of one wallet. */
export function evmCounterparties(wallet: string, transfers: readonly EvmTransfer[], limit = 12): EvmParty[] {
  const me = wallet.toLowerCase();
  const by = new Map<string, EvmParty>();
  const seen = new Set<string>();
  for (const t of transfers) {
    if (t.token !== null || seen.has(t.id) || (t.from === me) === (t.to === me)) continue;
    seen.add(t.id);
    const other = t.from === me ? t.to : t.from;
    const p = by.get(other) ?? { address: other, out: 0, in: 0, count: 0 };
    if (t.from === me) p.out += t.amount;
    else p.in += t.amount;
    p.count++;
    by.set(other, p);
  }
  return [...by.values()].sort((a, b) => b.out + b.in - (a.out + a.in)).slice(0, limit);
}

export interface EvmRisk { isContract: boolean; owner: "none" | "renounced" | "held"; ownerAddress: string | null; proxy: boolean; canMint: boolean; canPause: boolean }

/**
 * Observed contract facts. `canMint` / `canPause` only mean the bytecode holds that function selector. Not a honeypot
 * test and never a safety verdict.
 */
export function evmRisk(code: string, ownerResult: string | null, proxySlot: string | null): EvmRisk {
  const c = code.toLowerCase();
  const isContract = c.length > 2;
  const ownerAddress = ownerResult && /^0x[0-9a-fA-F]{64}$/.test(ownerResult) ? `0x${ownerResult.slice(-40).toLowerCase()}` : null;
  const has = (selector: string) => c.includes(`63${selector}`);
  return {
    isContract,
    owner: !ownerAddress ? "none" : ownerAddress === ZERO || ownerAddress === DEAD ? "renounced" : "held",
    ownerAddress: ownerAddress === ZERO || ownerAddress === DEAD ? null : ownerAddress,
    proxy: Boolean(proxySlot && /[1-9a-f]/i.test(proxySlot.slice(2))),
    canMint: has("40c10f19") || has("a0712d68"),
    canPause: has("8456cb59"),
  };
}
