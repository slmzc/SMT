import "server-only";
import type { StoredCluster } from "@smia/shared";
import { MEMBERS_READ, type ClusterData } from "./cluster-coins";
import { buildNetworkView } from "./network-view";

/** What the cluster page draws for one cluster: the map and the reasons in words. Uses the data already read for its coins. */
export async function describeCluster(cluster: StoredCluster, data: Pick<ClusterData, "edges" | "wins">) {
  const members = cluster.members.slice(0, MEMBERS_READ);
  const inside = new Set(members);
  const unique = [...new Map(data.edges.map((e) => [`${e.type}|${e.from}|${e.to}`, e])).values()].filter((e) => inside.has(e.from) && inside.has(e.to) && !e.viaInfrastructure);
  const view = await buildNetworkView(
    members.map((address) => ({ address })),
    unique,
    new Map(members.map((a) => [a, { verdict: data.wins.has(a) ? ("winner" as const) : null, detail: data.wins.has(a) ? [`Won on ${data.wins.get(a)} token(s).`] : [] }])),
    [],
    cluster.chain,
  );
  const reasons = view.network.groups.flatMap((g) => g.sentences);
  if (!reasons.length) reasons.push("The stored links between these wallets are weak or indirect; open a wallet to see its evidence.");
  if (cluster.members.length > members.length) reasons.push(`Only the first ${members.length} of ${cluster.members.length} wallets are drawn.`);
  return { ...view, reasons };
}
