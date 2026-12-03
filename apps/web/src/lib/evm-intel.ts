import "server-only";
import { evmCounterparties, evmEarlyBuyers, evmRisk, sharedFunders, type EvmChain, type EvmTransfer, type GoPlusReport } from "@smia/shared";
import { toTransfer, type AlchemyProvider } from "./alchemy";
import { FallbackMarketProvider } from "./market-fallback";
import { budgeted } from "./evm-read";
import { getGoPlus } from "./goplus";
import { loadOrRead, storedResult } from "./evm-snapshot";

type Rpc = AlchemyProvider["rpc"];
const BUYERS = 20;
const FUNDER_CHECKS = 15;
const PAGES = 2;

/** One transfers request; retried without block metadata for networks that do not give it. */
export async function transfers(rpc: Rpc, filter: Record<string, unknown>): Promise<{ list: EvmTransfer[]; pageKey?: string }> {
  const base = { fromBlock: "0x0", toBlock: "latest", excludeZeroValue: true, ...filter };
  let r: { transfers?: Record<string, unknown>[]; pageKey?: string };
  try {
    r = (await rpc("alchemy_getAssetTransfers", [{ ...base, withMetadata: true }])) as typeof r;
  } catch (e) {
    if (!(e instanceof Error) || !/metadata/i.test(e.message)) throw e;
    r = (await rpc("alchemy_getAssetTransfers", [base])) as typeof r;
  }
  return { list: (r?.transfers ?? []).flatMap((x) => toTransfer(x) ?? []), pageKey: r?.pageKey };
}

export async function readLaunch(rpc: Rpc, token: string, pool: string | null) {
  const all: EvmTransfer[] = [];
  let pageKey: string | undefined;
  for (let i = 0; i < PAGES; i++) {
    const r = await transfers(rpc, { contractAddresses: [token], category: ["erc20"], order: "asc", maxCount: "0x3e8", ...(pageKey ? { pageKey } : {}) });
    all.push(...r.list);
    pageKey = r.pageKey;
    if (!pageKey) break;
  }
  const launch = evmEarlyBuyers(all, { token, pool, limit: BUYERS });
  // Who sent each early buyer its first coin. Contracts that cannot be funded this way are simply left out.
  const funderOf = new Map<string, string>();
  for (const b of launch.buyers.slice(0, FUNDER_CHECKS)) {
    const first = (await transfers(rpc, { toAddress: b.address, category: ["external"], order: "asc", maxCount: "0x1" })).list[0];
    if (first) funderOf.set(b.address, first.from);
  }
  return { ...launch, funderOf: [...funderOf], groups: sharedFunders(funderOf), scanned: all.length, truncated: Boolean(pageKey) };
}

export async function readMoney(rpc: Rpc, wallet: string) {
  const q = (side: "toAddress" | "fromAddress", order: "asc" | "desc", maxCount: string) => transfers(rpc, { [side]: wallet, category: ["external"], order, maxCount });
  const first = (await q("toAddress", "asc", "0x1")).list[0] ?? null;
  const incoming = await q("toAddress", "desc", "0x1f4");
  const outgoing = await q("fromAddress", "desc", "0x1f4");
  return {
    first: first ? { from: first.from, amount: first.amount, at: first.at, hash: first.hash } : null,
    parties: evmCounterparties(wallet, [...incoming.list, ...outgoing.list]),
    truncated: Boolean(incoming.pageKey || outgoing.pageKey),
  };
}

export const getEvmLaunch = (chain: EvmChain, token: string) =>
  budgeted(chain, `launch:${token}`, PAGES * 2 + FUNDER_CHECKS * 2, async (rpc) => {
    const pair = await new FallbackMarketProvider().fetchPair(chain, token).catch(() => null);
    return readLaunch(rpc, token, pair?.pairAddress ?? null);
  });

export const getEvmMoney = (chain: EvmChain, wallet: string) => budgeted(chain, `money:${wallet}`, 6, (rpc) => readMoney(rpc, wallet));

export const getEvmRisk = (chain: EvmChain, token: string) =>
  budgeted(chain, `risk:${token}`, 3, async (rpc) => {
    const code = (await rpc("eth_getCode", [token, "latest"])) as string;
    // A contract without owner() answers with an error; that is "no owner function", not a failure.
    const owner = (await rpc("eth_call", [{ to: token, data: "0x8da5cb5b" }, "latest"]).catch(() => null)) as string | null;
    const slot = (await rpc("eth_getStorageAt", [token, "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc", "latest"])) as string;
    return evmRisk(code, owner, slot);
  });

export type EvmLaunchData = Awaited<ReturnType<typeof readLaunch>>;
export type EvmMoneyData = Awaited<ReturnType<typeof readMoney>>;

/*
 * Page-facing reads. With `read` false only a stored result is returned (no provider call); `again` replaces it.
 */
export const loadEvmLaunch = (chain: EvmChain, token: string, o: { read: boolean; again?: boolean }) =>
  o.read || o.again ? loadOrRead<EvmLaunchData>("evm_launch", chain, token, () => getEvmLaunch(chain, token), o.again) : storedResult<EvmLaunchData>("evm_launch", chain, token);

export const loadEvmMoney = (chain: EvmChain, wallet: string, o: { read: boolean; again?: boolean }) =>
  o.read || o.again ? loadOrRead<EvmMoneyData>("evm_money", chain, wallet, () => getEvmMoney(chain, wallet), o.again) : storedResult<EvmMoneyData>("evm_money", chain, wallet);

export const loadEvmRisk = (chain: EvmChain, token: string, again = false) =>
  loadOrRead<NonNullable<Awaited<ReturnType<typeof getEvmRisk>>>>("evm_risk", chain, token, () => getEvmRisk(chain, token), again);

/** GoPlus's report for a token: stored once, read again only on request. */
export const loadGoPlus = (chain: EvmChain, token: string, again = false) => loadOrRead<GoPlusReport>("goplus", chain, token, () => getGoPlus(chain, token), again);
