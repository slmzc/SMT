import "server-only";
import {
  EVM_CHAINS, EVM_NATIVE, SyntheticTokenProvider, WRAPPED_NATIVE, buildEntityIndex, extractEarlyBuyerObservations, isEvmChain, leaseBudget, linkedAddresses,
  normalizeEvmBatch, normalizeHeliusTransfers, normalizeTokenBuyers, syntheticAddress, transferHistory, utcDay, verifiedCoin, verifiedOnChain,
  type Chain, type EvmChain, type HistoryEntry, type LinkedAddress, type Trade, type Transfer,
} from "@smia/shared";
import { AlchemyProvider } from "./alchemy";
import { transfers } from "./evm-intel";
import { publicBatch } from "./evm-market";
import { budgeted, publicRpc, readSupply } from "./evm-read";
import { loadOrRead, storedResult, type Stored } from "./evm-snapshot";
import { HeliusProvider } from "./helius";
import { logger } from "./logger";
import { HELIUS, leaseHelius } from "./provider-budget";
import { getRepository } from "./repository";
import { getRuntimeConfig } from "./runtime-settings";

/** Reads behind the Explore pages. Nothing here saves a wallet or token to the user's lists. */
/** `history` is absent in results stored before it was added. */
export interface LinksData { parties: LinkedAddress[]; read: number; truncated: boolean; contracts: string[]; history?: HistoryEntry[] }
export interface TradesData { trades: Trade[]; truncated: boolean }
export interface BuyersData { buyers: { address: string; rank?: number; at: string; amount: number | null; paid: number | null; paidIn: string | null }[]; launchReached: boolean; read: number }

export type EvmKind = "token" | "contract" | "wallet";
export interface ChainPresence { chain: EvmChain; answered: boolean; contract: boolean; sent: number; coin: number }

/** Where a 0x address is in use. Keyless public endpoints only: this costs nothing from the daily budget. */
export async function evmPresence(address: string): Promise<ChainPresence[]> {
  const live = (await getRuntimeConfig()).mode === "live";
  return Promise.all(EVM_CHAINS.map(async (chain) => {
    const none = { chain, answered: false, contract: false, sent: 0, coin: 0 };
    if (!live) return none;
    try {
      const [code, sent, coin] = await publicBatch(chain, [["eth_getCode", [address, "latest"]], ["eth_getTransactionCount", [address, "latest"]], ["eth_getBalance", [address, "latest"]]]);
      if (typeof code !== "string") return none;
      // 0xef0100… is a plain account that delegates to code (EIP-7702).
      const contract = code.length > 2 && !code.toLowerCase().startsWith("0xef0100");
      return { chain, answered: true, contract, sent: Number(sent ?? 0), coin: Number(coin ?? 0) / 1e18 };
    } catch (e) {
      logger.warn("explore: chain did not answer", { chain, error: e instanceof Error ? e.name : "error" });
      return none;
    }
  }));
}

/** The chain to show when the link names none: a contract first, then the most used account. */
export const firstUsed = (rows: readonly ChainPresence[]): EvmChain =>
  (rows.find((r) => r.contract) ?? [...rows].sort((a, b) => b.sent - a.sent || b.coin - a.coin)[0])?.chain ?? "ethereum";

export async function evmKind(chain: EvmChain, address: string, presence: ChainPresence | undefined): Promise<EvmKind> {
  if (verifiedCoin(chain, address)) return "token";
  if (!presence?.contract) return "wallet";
  return (await readSupply(publicRpc(chain), address).catch(() => null)) ? "token" : "contract";
}

// ---- demo data: invented, never stored, always labelled by the page ----------------------------------------------

const fake = (chain: Chain, i: number) => (chain === "solana" ? syntheticAddress(`buyer-${i}`) : `0x${(i + 1).toString(16).repeat(40).slice(0, 40)}`);

function demoLinks(chain: Chain, address: string): LinksData {
  const mine = [0, 1, 2, 3].map((i) => fake(chain, i)).filter((a) => a !== address);
  const mint = chain === "solana" ? "So11111111111111111111111111111111111111112" : EVM_NATIVE;
  const list: Transfer[] = mine.map((other, i) => ({ signature: `demo${i}`, blockTime: `2026-01-0${i + 1}T10:00:00.000Z`, from: i % 2 ? other : address, to: i % 2 ? address : other, mint, amount: 3 - i * 0.5 }));
  // One verified coin and one unknown token, so both ways of naming a coin can be seen.
  const usdc = verifiedOnChain(chain).find((c) => c.symbol === "USDC" || c.symbol === "USDG")?.address;
  const junk = chain === "solana" ? syntheticAddress("demo-junk") : `0x${"d".repeat(40)}`;
  for (const [i, token] of [usdc, junk].entries()) if (token && mine[0]) list.push({ signature: `demot${i}`, blockTime: `2026-01-0${i + 6}T10:00:00.000Z`, from: mine[0], to: address, mint: token, amount: 25 });
  return { parties: linkedAddresses(chain, address, list), history: transferHistory(chain, address, list), read: list.length, truncated: false, contracts: [] };
}

const demoStored = <T>(data: T): Stored<T> => ({ data, observedAt: new Date().toISOString(), saved: false });

// ---- paid reads: only when the person asks; the answer is kept so going back costs nothing ------------------------

export async function readEvmLinks(rpc: AlchemyProvider["rpc"], batch: AlchemyProvider["batch"], chain: EvmChain, address: string): Promise<LinksData> {
  const list: Transfer[] = [];
  let truncated = false;
  const seen = new Set<string>();
  for (const side of ["toAddress", "fromAddress"] as const) {
    const r = await transfers(rpc, { [side]: address, category: ["external", "erc20"], order: "desc", maxCount: "0x1f4" });
    truncated ||= Boolean(r.pageKey);
    for (const t of r.list) {
      if (seen.has(t.id)) continue;
      seen.add(t.id);
      const mint = t.token === null || t.token === WRAPPED_NATIVE[chain] ? EVM_NATIVE : t.token;
      list.push({ signature: t.hash, blockTime: t.at ?? "", from: t.from, to: t.to, mint, amount: t.amount });
    }
  }
  const zero = /^0x0{36}(0000|dead)$/;
  const between = list.filter((t) => !zero.test(t.from) && !zero.test(t.to) && t.from !== WRAPPED_NATIVE[chain] && t.to !== WRAPPED_NATIVE[chain]);
  const parties = linkedAddresses(chain, address, between);
  const checked = parties.slice(0, 20);
  const codes = await batch(checked.map((p) => ["eth_getCode", [p.address, "latest"]]));
  const contracts = checked.filter((_, i) => { const c = codes[i]; return typeof c === "string" && c.length > 2 && !c.toLowerCase().startsWith("0xef0100"); }).map((p) => p.address);
  return { parties, history: transferHistory(chain, address, between), read: list.length, truncated, contracts };
}

async function readSolanaLinks(address: string, key: string): Promise<LinksData | null> {
  const repo = await getRepository();
  const lease = await leaseHelius(1, "manual");
  try {
    if (!lease.granted) return null;
    const page = await new HeliusProvider(key).fetchTransferHistory(address, { maxPages: 1 });
    await lease.wallets(repo).addProviderUsage(HELIUS, utcDay(new Date()), Math.max(1, page.pagesFetched));
    if (page.rateLimited && !page.pagesFetched) return null;
    const { transfers: list } = normalizeHeliusTransfers(page.transactions, address);
    return { parties: linkedAddresses("solana", address, list), history: transferHistory("solana", address, list), read: list.length, truncated: !page.reachedEnd, contracts: [] };
  } catch (e) {
    logger.warn("explore: connections unavailable", { error: e instanceof Error ? e.message : "error" });
    return null;
  } finally {
    await lease.release();
  }
}

export interface ReadChoice { read: boolean; again?: boolean }
const wanted = (o: ReadChoice) => o.read || Boolean(o.again);

export async function loadLinks(chain: Chain, address: string, o: ReadChoice): Promise<Stored<LinksData> | null> {
  const cfg = await getRuntimeConfig();
  if (cfg.mode === "demo") return wanted(o) ? demoStored(demoLinks(chain, address)) : null;
  if (!wanted(o)) return storedResult<LinksData>("links", chain, address);
  return loadOrRead<LinksData>("links", chain, address, async () => {
    if (cfg.mode !== "live") return null;
    if (chain === "solana") return cfg.heliusKey ? readSolanaLinks(address, cfg.heliusKey) : null;
    if (!isEvmChain(chain)) return null;
    return budgeted(chain, `links:${address}`, 4, (rpc, batch) => readEvmLinks(rpc, batch, chain, address));
  }, o.again);
}

async function readEvmTrades(chain: EvmChain, address: string, key: string, dailyCap: number): Promise<TradesData | null> {
  const repo = await getRepository();
  const day = utcDay(new Date());
  // One page each way plus the block times some networks leave out.
  const lease = await leaseBudget(repo, { provider: `alchemy:${chain}`, day, calls: 25, dailyCap });
  const provider = new AlchemyProvider(chain, key, { maxCalls: lease.granted });
  try {
    if (lease.granted < 2) return null;
    const page = await provider.fetchSwapHistory(address, { maxPages: 1 });
    const { trades } = normalizeEvmBatch(page.transactions, address);
    return { trades: trades.slice(0, 40), truncated: !page.reachedEnd };
  } catch (e) {
    logger.warn("explore: trades unavailable", { chain, error: e instanceof Error ? e.message : "error" });
    return null;
  } finally {
    await lease.wallets(repo).addProviderUsage(`alchemy:${chain}`, day, provider.calls);
    await lease.release();
  }
}

/** Recent trades of an EVM wallet. (Solana's come with its first look.) */
export async function loadEvmTrades(chain: EvmChain, address: string, o: ReadChoice): Promise<Stored<TradesData> | null> {
  const cfg = await getRuntimeConfig();
  if (cfg.mode === "demo") return wanted(o) ? demoStored({ trades: [], truncated: false }) : null;
  if (!wanted(o)) return storedResult<TradesData>("trades", chain, address);
  const key = cfg.mode === "live" ? cfg.alchemyKeys[chain] : null;
  return loadOrRead<TradesData>("trades", chain, address, async () => (key ? readEvmTrades(chain, address, key, cfg.dailyApiCap) : null), o.again);
}

const BUYER_PAGES = 2;

export async function toBuyers(transactions: readonly unknown[], mint: string, rateLimitedEmpty: boolean): Promise<BuyersData> {
  const norm = normalizeTokenBuyers(transactions, mint);
  const times = transactions.map((t) => Number((t as { timestamp?: unknown }).timestamp)).filter(Number.isFinite);
  const launchReached = (times.length < 2 || times[0]! <= times[times.length - 1]!) && !rateLimitedEmpty;
  const entities = buildEntityIndex(await (await getRepository()).listKnownEntities("solana"));
  const res = extractEarlyBuyerObservations(norm.events, { tokenId: "explore", mint, provider: "helius", launchReached, entities, settings: { topN: 20 } });
  return {
    buyers: res.observations.filter((b) => !b.excluded).map((b) => ({ address: b.walletAddress, at: b.firstBuyAt, amount: b.tokenAmount, paid: b.quoteAmount, paidIn: b.quoteKind })),
    launchReached, read: transactions.length,
  };
}

async function readSolanaBuyers(mint: string, key: string): Promise<BuyersData | null> {
  const repo = await getRepository();
  const lease = await leaseHelius(BUYER_PAGES, "manual");
  try {
    if (!lease.granted) return null;
    const raw = await new HeliusProvider(key).fetchTokenEarliestHistory(mint, { maxPages: lease.granted });
    await lease.wallets(repo).addProviderUsage(HELIUS, utcDay(new Date()), Math.max(1, raw.pagesFetched));
    if (raw.rateLimited && !raw.pagesFetched) return null;
    return await toBuyers(raw.transactions, mint, false);
  } catch (e) {
    logger.warn("explore: early buyers unavailable", { error: e instanceof Error ? e.message : "error" });
    return null;
  } finally {
    await lease.release();
  }
}

export async function loadSolanaBuyers(mint: string, o: ReadChoice): Promise<Stored<BuyersData> | null> {
  const cfg = await getRuntimeConfig();
  if (cfg.mode === "demo") {
    if (!wanted(o)) return null;
    const page = await new SyntheticTokenProvider(mint).fetchTokenEarliestHistory(mint);
    return demoStored(await toBuyers(page.transactions, mint, false));
  }
  if (!wanted(o)) return storedResult<BuyersData>("sol_buyers", "solana", mint);
  return loadOrRead<BuyersData>("sol_buyers", "solana", mint, async () => (cfg.mode === "live" && cfg.heliusKey ? readSolanaBuyers(mint, cfg.heliusKey) : null), o.again);
}

/** Names known to the app for addresses met while exploring: saved wallets and known exchanges, bridges and the like. */
export async function describeAddresses(chain: Chain, addresses: readonly string[]) {
  try {
    const repo = await getRepository();
    const [saved, known] = await Promise.all([repo.lookupWallets(chain, [...addresses]), repo.listKnownEntities(chain)]);
    const entities = buildEntityIndex(known);
    return new Map(addresses.map((a) => [a, { saved: saved.get(a) ?? null, entity: entities.get(chain, a) ?? null }]));
  } catch (e) {
    logger.warn("explore: stored names unavailable", { error: e instanceof Error ? e.name : "error" });
    return new Map<string, { saved: null; entity: null }>();
  }
}

