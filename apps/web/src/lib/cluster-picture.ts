import "server-only";
import { isEvmChain, tokenResults, type RelationshipEdge, type StoredCluster } from "@smia/shared";
import { buildNetworkView } from "./network-view";
import { getRepository } from "./repository";
import { getEvmTokenNames, getTokenNames } from "./token-names";

/** What the cluster page draws for one cluster: the map, the reasons in words, and tokens the members have in common. */
export async function describeCluster(cluster: StoredCluster) {
  const repo = await getRepository();
  const members = cluster.members.slice(0, 30);
  const edges: RelationshipEdge[] = [];
  const traded = new Map<string, { traders: number; winners: number }>();
  const verdicts = new Map<string, number>();
  for (const address of members) {
    edges.push(...(await repo.listRelationships({ chain: cluster.chain, address, limit: 50 })));
    const w = await repo.findWallet(cluster.chain, address);
    if (!w) continue;
    for (const r of tokenResults(await repo.listTrades(w.id, 2000))) {
      const t = traded.get(r.mint) ?? { traders: 0, winners: 0 };
      t.traders += 1;
      if (r.verdict === "winner") {
        t.winners += 1;
        verdicts.set(address, (verdicts.get(address) ?? 0) + 1);
      }
      traded.set(r.mint, t);
    }
  }
  const shared = [...traded].filter(([, t]) => t.traders >= 2).sort((a, b) => b[1].winners - a[1].winners || b[1].traders - a[1].traders).slice(0, 8).map(([mint, t]) => ({ mint, ...t }));
  const inside = new Set(members);
  const unique = [...new Map(edges.map((e) => [`${e.type}|${e.from}|${e.to}`, e])).values()].filter((e) => inside.has(e.from) && inside.has(e.to) && !e.viaInfrastructure);
  const view = await buildNetworkView(
    members.map((address) => ({ address })),
    unique,
    new Map(members.map((a) => [a, { verdict: verdicts.has(a) ? ("winner" as const) : null, detail: verdicts.has(a) ? [`Won on ${verdicts.get(a)} token(s).`] : [] }])),
    [],
    cluster.chain,
  );
  const reasons = view.network.groups.flatMap((g) => g.sentences);
  if (!reasons.length) reasons.push("The stored links between these wallets are weak or indirect; open a wallet to see its evidence.");
  if (cluster.members.length > members.length) reasons.push(`Only the first ${members.length} of ${cluster.members.length} wallets are drawn.`);
  return { ...view, reasons, shared, tokens: isEvmChain(cluster.chain) ? await getEvmTokenNames(cluster.chain, shared.map((s) => s.mint)) : await getTokenNames(shared.map((s) => s.mint)) };
}
