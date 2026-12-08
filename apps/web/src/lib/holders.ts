import "server-only";
import {
  GOPLUS_CHAIN_ID, buildEntityIndex, isEvmChain, parseGoPlusHolders, solanaHolders, syntheticAddress, utcDay,
  type BigHolder, type Chain, type HoldersData,
} from "@smia/shared";
import { loadOrRead, storedResult, type Stored } from "./evm-snapshot";
import { nameAndTrim } from "./holder-names";
import { logger } from "./logger";
import { getMarketSwitches } from "./market-switches";
import { HELIUS, leaseHelius } from "./provider-budget";
import { getRepository } from "./repository";
import { getRuntimeConfig } from "./runtime-settings";
import { SolanaTokenRiskProvider } from "./token-risk";

const SOLANA_CALLS = 4;

async function readSolana(mint: string, key: string): Promise<HoldersData | null> {
  const repo = await getRepository();
  const lease = await leaseHelius(SOLANA_CALLS, "manual");
  try {
    if (lease.granted < SOLANA_CALLS) return null;
    await lease.wallets(repo).addProviderUsage(HELIUS, utcDay(new Date()), SOLANA_CALLS);
    const raw = await new SolanaTokenRiskProvider(key).fetchHolders(mint);
    if (!raw) return null;
    const entities = buildEntityIndex(await repo.listKnownEntities("solana").catch(() => []));
    return solanaHolders({ ...raw, entityLabel: (a) => entities.get("solana", a)?.label ?? null });
  } catch (e) {
    logger.warn("holders: unavailable", { error: e instanceof Error ? e.message : "error" });
    return null;
  } finally {
    await lease.release();
  }
}

/** GoPlus lists the ten largest holders of an EVM token. Keyless; no Alchemy budget is used. */
async function readEvm(chain: Exclude<Chain, "solana">, token: string): Promise<HoldersData | null> {
  const chainId = GOPLUS_CHAIN_ID[chain];
  if (!(await getMarketSwitches()).goplus || !chainId) return null;
  try {
    const res = await fetch(`https://api.gopluslabs.io/api/v1/token_security/${chainId}?contract_addresses=${encodeURIComponent(token)}`, { headers: { accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(8_000) });
    if (!res.ok) throw new Error(`GoPlus ${res.status}`);
    return parseGoPlusHolders(chain, await res.json(), token);
  } catch (e) {
    logger.warn("holders: GoPlus unavailable", { chain, error: e instanceof Error ? e.message : "error" });
    return null;
  }
}

/** Invented holders; the first few are the given early buyers so the match can be tried. */
function demo(chain: Chain, seed: readonly string[]): HoldersData {
  const mine = (i: number) => (chain === "solana" ? syntheticAddress(`holder-${i}`) : `0x${(i + 5).toString(16).repeat(40).slice(0, 40)}`);
  const pcts = [18.2, 9.4, 6.1, 4.8, 3.3, 2.9];
  const holders: BigHolder[] = pcts.map((pct, i) => ({
    address: i < 2 || i > 3 ? mine(i) : seed[i - 2] ?? mine(i), amount: pct * 10_000_000, pct, kind: i === 0 ? "contract" : "wallet", locked: false, tag: i === 0 ? "Synthetic pool" : null, accounts: 1,
  }));
  return { holders, source: chain === "solana" ? "solana-rpc" : "goplus", totalHolders: 812, listedPct: Math.round(pcts.reduce((n, p) => n + p, 0) * 10) / 10 };
}

/** Demo mode saves nothing, so a demo read is only remembered by this server process, to behave like a saved one. */
const demoKept = ((globalThis as { __smiaDemoHolders?: Map<string, Stored<HoldersData>> }).__smiaDemoHolders ??= new Map());

export interface HolderChoice { read: boolean; again?: boolean; seed?: readonly string[] }

/** Stored result without being asked; a read only when asked (`read`) or replaced (`again`). */
export async function loadHolders(chain: Chain, token: string, o: HolderChoice): Promise<Stored<HoldersData> | null> {
  const cfg = await getRuntimeConfig();
  const asked = o.read || Boolean(o.again);
  if (cfg.mode === "demo") {
    const k = `${chain}|${token}`;
    if (!asked) return demoKept.get(k) ?? null;
    const fresh: Stored<HoldersData> = { data: await nameAndTrim(chain, token, demo(chain, o.seed ?? [])), observedAt: new Date().toISOString(), saved: false };
    demoKept.set(k, fresh);
    return fresh;
  }
  if (!asked) return storedResult<HoldersData>("holders", chain, token);
  return loadOrRead<HoldersData>("holders", chain, token, async () => {
    if (cfg.mode !== "live") return null;
    const data = isEvmChain(chain) ? await readEvm(chain, token) : cfg.heliusKey ? await readSolana(token, cfg.heliusKey) : null;
    return data ? nameAndTrim(chain, token, data) : null;
  }, o.again);
}

/** address → share of supply, for marking big holders inside an early-buyer list. Stored results only: free. */
export async function holderShares(chain: Chain, token: string): Promise<Record<string, number | null>> {
  const stored = await storedResult<HoldersData>("holders", chain, token).catch(() => null);
  return Object.fromEntries((stored?.data.holders ?? []).map((h) => [h.address, h.pct]));
}

