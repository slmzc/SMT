import "server-only";
import {
  EVM_CHAINS, buildEntityIndex, evmWinnerSummary, judgeTrader, shortAddress,
  type EvmChain, type EvmWinnerSummary, type TokenIdentity, type TraderRecord,
} from "@smia/shared";
import { loadActivity } from "./activity";
import { logger } from "./logger";
import { getRepository } from "./repository";
import { getEvmTokenNames } from "./token-names";

const WALLETS_PER_CHAIN = 200;
const BATCH = 10;
/** Winners listed (and named) per chain. */
export const EVM_LISTED = 50;

export interface EvmWinnerRow extends EvmWinnerSummary {
  address: string;
  walletId: string;
  label: string;
  record: TraderRecord;
}

export interface EvmChainWinners {
  chain: EvmChain;
  rows: EvmWinnerRow[];
  /** Active wallets whose stored trades were read. */
  checked: number;
  names: Map<string, TokenIdentity>;
  activity: Awaited<ReturnType<typeof loadActivity>>;
  failed: boolean;
}

async function readChain(chain: EvmChain): Promise<EvmChainWinners> {
  const repo = await getRepository();
  const [page, known] = await Promise.all([repo.listWallets({ chain, status: "active", pageSize: WALLETS_PER_CHAIN, page: 1 }), repo.listKnownEntities(chain)]);
  const entities = buildEntityIndex(known);
  const wallets = page.items.filter((w) => !entities.has(chain, w.address));
  const rows: EvmWinnerRow[] = [];
  for (let i = 0; i < wallets.length; i += BATCH) {
    await Promise.all(wallets.slice(i, i + BATCH).map(async (w) => {
      const trades = await repo.listTrades(w.id, 2000);
      const summary = evmWinnerSummary(chain, trades);
      if (summary) rows.push({ ...summary, address: w.address, walletId: w.id, label: w.displayLabel ?? shortAddress(w.address, 6, 4), record: judgeTrader(trades) });
    }));
  }
  rows.sort((a, b) => a.address.localeCompare(b.address));
  const listed = rows.slice(0, EVM_LISTED);
  const [names, activity] = await Promise.all([
    getEvmTokenNames(chain, [...new Set(listed.flatMap((r) => r.wins.map((w) => w.mint)))]),
    loadActivity(listed.map((r) => ({ address: r.address, walletId: r.walletId, chain }))),
  ]);
  return { chain, rows, checked: wallets.length, names, activity, failed: false };
}

/** Winning EVM wallets per chain, from stored trades only (no trade-history provider calls). Chains never mix. */
export function loadEvmWinners(): Promise<EvmChainWinners[]> {
  return Promise.all(EVM_CHAINS.map((chain) => readChain(chain).catch((e): EvmChainWinners => {
    logger.warn("evm winners unavailable", { chain, error: e instanceof Error ? e.message : "unknown" });
    return { chain, rows: [], checked: 0, names: new Map(), activity: new Map(), failed: true };
  })));
}
