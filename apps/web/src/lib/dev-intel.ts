import "server-only";
import { DEV_SOURCE, devRecords, tokenResults, type DevRecord, type RelationshipEdge, type TokenRecord, type Trade } from "@smia/shared";
import { getRepository } from "./repository";

export async function loadDevs() {
  const repo = await getRepository();
  const all = devRecords(await repo.listDiscoveryEvents({ sources: [DEV_SOURCE], limit: 2000 }));
  const byMint = new Map(all.map((d) => [d.mint, d]));
  const byAddress = new Map<string, DevRecord[]>();
  for (const d of all) byAddress.set(d.address, [...(byAddress.get(d.address) ?? []), d]);
  return { all, byMint, byAddress };
}

export interface DevView {
  record: DevRecord;
  walletId: string;
  label: string | null;
  followed: boolean;
  analyzed: boolean;
  trades: Trade[];
  result: ReturnType<typeof tokenResults>[number] | null;
  /** Direct money between the creator and an early buyer. */
  insiders: { address: string; direction: "sent" | "received"; totalSol: number | null; firstAt: string; lastAt: string }[];
  otherTokens: DevRecord[];
}

/** Everything about one token's creator, from stored data only. */
export async function loadDevView(token: TokenRecord, buyers: readonly string[]): Promise<{ view: DevView | null; edges: RelationshipEdge[] }> {
  const devs = await loadDevs();
  const record = devs.byMint.get(token.address);
  if (!record) return { view: null, edges: [] };
  const repo = await getRepository();
  const wallet = await repo.findWallet(token.chain, record.address);
  if (!wallet) return { view: null, edges: [] };
  const [trades, edges] = await Promise.all([repo.listTrades(wallet.id, 2000), repo.listRelationships({ chain: token.chain, address: record.address, limit: 100 })]);
  const set = new Set(buyers.filter((a) => a !== record.address));
  const insiders = new Map<string, DevView["insiders"][number]>();
  for (const e of edges) {
    if (!e.directed || e.viaInfrastructure) continue;
    const sent = e.from === record.address;
    const other = sent ? e.to : e.from;
    if (!set.has(other)) continue;
    const key = `${other}:${sent}`;
    const cur = insiders.get(key);
    // A funding row and a transfer row can describe the same money: take the larger, never the sum.
    insiders.set(key, {
      address: other, direction: sent ? "sent" : "received",
      totalSol: Math.max(cur?.totalSol ?? 0, e.totalSol ?? 0) || null,
      firstAt: cur && cur.firstAt < e.firstSeen ? cur.firstAt : e.firstSeen,
      lastAt: cur && cur.lastAt > e.lastSeen ? cur.lastAt : e.lastSeen,
    });
  }
  const mine = trades.filter((t) => t.tokenMint === token.address);
  return {
    view: {
      record, walletId: wallet.id, label: wallet.displayLabel, followed: wallet.isMonitored, analyzed: wallet.metricsSnapshots.length > 0,
      trades: mine, result: tokenResults(trades).find((r) => r.mint === token.address) ?? null,
      insiders: [...insiders.values()], otherTokens: (devs.byAddress.get(record.address) ?? []).filter((d) => d.mint !== token.address),
    },
    edges,
  };
}
