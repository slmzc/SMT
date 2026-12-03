import "server-only";
import { buildEntityIndex, buildNetwork, formatLKDateTime, nativeSymbol, shortAddress, type Chain, type NetworkMember, type RelationshipEdge, type TokenVerdict } from "@smia/shared";
import type { NetworkInfo } from "@/components/network-graph";
import { loadDevs } from "./dev-intel";
import { getRepository } from "./repository";

/** Data for the bubble map: layout plus one plain-language card per dot. */
export async function buildNetworkView(
  members: readonly NetworkMember[],
  edges: readonly RelationshipEdge[],
  extra: ReadonlyMap<string, { verdict?: TokenVerdict | null; detail?: string[] }> = new Map(),
  pairs: ReadonlyArray<{ a: string; b: string; note: string }> = [],
  chain: Chain = "solana",
) {
  const devs = await loadDevs();
  const repo = await getRepository();
  const entities = buildEntityIndex(await repo.listKnownEntities(chain));
  const lookup = await repo.lookupWallets(chain, [...new Set([...members.map((m) => m.address), ...edges.flatMap((e) => [e.from, e.to])])]);
  const nameOf = (a: string) => entities.get(chain, a)?.label ?? lookup.get(a)?.displayLabel ?? shortAddress(a, 4, 4);
  const network = buildNetwork(members, edges, { isService: (a) => entities.has(chain, a), nameOf, pairs, isDev: (a) => devs.byAddress.has(a) });
  const info: Record<string, NetworkInfo> = {};
  for (const n of network.nodes) {
    const x = extra.get(n.address);
    const detail = [...(x?.detail ?? [])];
    const made = devs.byAddress.get(n.address);
    if (made) detail.unshift(`DEV: likely creator of ${made.length} analyzed token(s) (inferred).`);
    for (const l of network.links) {
      if (l.style === "same-time") continue;
      if (l.style === "behaviour") {
        if (l.from === n.address || l.to === n.address) detail.push(`With ${nameOf(l.from === n.address ? l.to : l.from)}: ${l.note}`);
        continue;
      }
      const sol = `${l.totalSol ? ` (${l.totalSol.toFixed(chain === "solana" ? 2 : 4)} ${nativeSymbol(chain)})` : ""}${l.firstAt ? ` on ${formatLKDateTime(l.firstAt)}${l.lastAt && l.lastAt !== l.firstAt ? `, latest ${formatLKDateTime(l.lastAt)}` : ""}` : ""}`;
      if (l.from === n.address) detail.push(`${l.style === "funding" ? "First funded" : "Sent money to"} ${nameOf(l.to)}${sol}.`);
      if (l.to === n.address) detail.push(`${l.style === "funding" ? "First funded by" : "Received money from"} ${nameOf(l.from)}${sol}.`);
    }
    info[n.address] = { label: nameOf(n.address), walletId: lookup.get(n.address)?.id ?? null, verdict: x?.verdict ?? null, detail: detail.slice(0, 10) };
  }
  return { network, info, nameOf };
}
