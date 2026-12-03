import "server-only";
import {
  DEV_SOURCE, EVM_CHAINS, WINNER_SOURCE, clusterCoins, isEvmChain, tokenResults,
  type Chain, type ClusterCoin, type CoinFact, type CoinTie, type EvmChain, type RelationshipEdge, type StoredCluster, type TokenIdentity,
} from "@smia/shared";
import { storedResult } from "./evm-snapshot";
import type { EvmLaunchData } from "./evm-intel";
import { logger } from "./logger";
import { MOVE_SOURCE } from "./move-source";
import { getRepository, getTokenRepository } from "./repository";
import { getEvmTokenNames, getTokenNames } from "./token-names";

/** Members read per cluster, and clusters whose wallet histories are read, to bound the page's database work. */
export const MEMBERS_READ = 30;
export const CLUSTERS_READ = 12;
/** Coins listed on one cluster card. */
export const COINS_LISTED = 24;

const SOURCES: Record<string, CoinTie> = { "early-buyers": "early", "reverse-campaign": "early", [WINNER_SOURCE]: "won", [DEV_SOURCE]: "created", [MOVE_SOURCE]: "moved" };

export interface ClusterData {
  coins: ClusterCoin[];
  /** Coins not listed because of the cap. */
  more: number;
  edges: RelationshipEdge[];
  /** Winning tokens per member, from stored trades. */
  wins: Map<string, number>;
  /** False when only token analyses were looked at, not the members' histories. */
  historyRead: boolean;
}

/** Ties found by token analyses (stored discovery records, and saved EVM early-buyer reads). No provider calls. */
async function analysisFacts(chains: ReadonlySet<Chain>): Promise<Map<Chain, CoinFact[]>> {
  const facts = new Map<Chain, CoinFact[]>();
  const add = (chain: Chain, f: CoinFact) => (facts.get(chain) ?? facts.set(chain, []).get(chain)!).push(f);
  const repo = await getRepository();
  for (const [source, tie] of Object.entries(SOURCES)) {
    for (const e of await repo.listDiscoveryEvents({ sources: [source], limit: 2000 })) {
      const mint = e.event.metadata?.mint;
      if (typeof mint === "string" && mint) add(e.chain, { mint, address: e.address, tie });
    }
  }
  for (const chain of EVM_CHAINS.filter((c): c is EvmChain => chains.has(c))) {
    try {
      const tokens = await (await getTokenRepository()).listTokens({ chain, status: "all", pageSize: 50 });
      await Promise.all(tokens.items.map(async (t) => {
        const launch = await storedResult<EvmLaunchData>("evm_launch", chain, t.address);
        for (const b of launch?.data.buyers ?? []) add(chain, { mint: t.address, address: b.address, tie: "early" });
      }));
    } catch (e) {
      logger.warn("saved early buyers unavailable", { chain, error: e instanceof Error ? e.message : "unknown" });
    }
  }
  return facts;
}

async function readCluster(cluster: StoredCluster, known: readonly CoinFact[], history: boolean): Promise<ClusterData> {
  const repo = await getRepository();
  const members = cluster.members.slice(0, MEMBERS_READ);
  const facts: CoinFact[] = [...known];
  const edges: RelationshipEdge[] = [];
  const wins = new Map<string, number>();
  if (history) {
    for (const address of members) {
      const rels = await repo.listRelationships({ chain: cluster.chain, address, limit: 50 });
      edges.push(...rels);
      const w = await repo.findWallet(cluster.chain, address);
      if (!w) continue;
      for (const r of tokenResults(await repo.listTrades(w.id, 2000))) {
        facts.push({ mint: r.mint, address, tie: "traded" });
        if (r.verdict === "winner") {
          facts.push({ mint: r.mint, address, tie: "won" });
          wins.set(address, (wins.get(address) ?? 0) + 1);
        }
      }
    }
    // Token transfers between two members, and tokens both ends of a link traded.
    const inside = new Set(members);
    for (const e of edges) {
      if (!inside.has(e.from) || !inside.has(e.to)) continue;
      for (const ev of e.evidence) {
        const mint = e.type === "shared_token" ? ev.note : ev.asset;
        const tie: CoinTie = e.type === "shared_token" ? "traded" : "moved";
        if (e.type === "shared_counterparty") continue;
        facts.push({ mint, address: e.from, tie }, { mint, address: e.to, tie });
      }
    }
  }
  const all = clusterCoins(cluster.chain, cluster.members, facts);
  return { coins: all.slice(0, COINS_LISTED), more: Math.max(0, all.length - COINS_LISTED), edges, wins, historyRead: history };
}

/** Which coins each cluster is tied to, keyed by cluster id. */
export async function loadClusterData(clusters: readonly StoredCluster[]): Promise<Map<string, ClusterData>> {
  const facts = await analysisFacts(new Set(clusters.map((c) => c.chain))).catch((e) => {
    logger.warn("token analysis records unavailable", { error: e instanceof Error ? e.message : "unknown" });
    return new Map<Chain, CoinFact[]>();
  });
  return new Map(await Promise.all(clusters.map(async (c, i) => {
    const known = facts.get(c.chain) ?? [];
    const data = await readCluster(c, known, i < CLUSTERS_READ).catch(() => readCluster(c, known, false));
    return [c.id, data] as const;
  })));
}

/** Names and icons for the listed coins, keyed "<chain>|<address>". */
export async function clusterCoinNames(wanted: readonly { chain: Chain; mint: string }[]): Promise<Map<string, TokenIdentity>> {
  const byChain = new Map<Chain, Set<string>>();
  for (const w of wanted) (byChain.get(w.chain) ?? byChain.set(w.chain, new Set()).get(w.chain)!).add(w.mint);
  const names = new Map<string, TokenIdentity>();
  for (const [chain, mints] of byChain) {
    const found = isEvmChain(chain) ? await getEvmTokenNames(chain, [...mints]) : await getTokenNames([...mints]);
    for (const [mint, id] of found) names.set(`${chain}|${mint}`, id);
  }
  return names;
}
