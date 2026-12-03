import { buildFlowGraph, nativeSymbol, shortAddress, type EntityIndex, type RelationshipEdge, type WalletLookup } from "@smia/shared";
import { loadDevs } from "@/lib/dev-intel";
import { RelationshipGraph } from "./relationship-graph";
import { T } from "@/components/t";

/** Server side: turns stored edges into the drawing's data. */
export async function FlowSection({ edges, focus, entities, lookup, focusLabel, recenterBase }: {
  edges: RelationshipEdge[]; focus: string; entities: EntityIndex; lookup: Map<string, WalletLookup>; focusLabel?: string; recenterBase?: string;
}) {
  const graph = buildFlowGraph(edges, focus);
  if (!graph.nodes.length) return <p className="text-sm text-muted"><T s={"No connections have been found for this address yet."} /></p>;
  const chain = edges[0]!.chain;
  const devs = await loadDevs();
  const nameOf = (address: string) => entities.get(chain, address)?.label ?? lookup.get(address)?.displayLabel ?? shortAddress(address, 5, 5);
  return (
    <RelationshipGraph
      unit={nativeSymbol(chain)}
      focusAddress={focus} focusDev={devs.byAddress.has(focus)} focusLabel={focusLabel ?? nameOf(focus)} hidden={graph.hidden} recenterBase={recenterBase}
      nodes={graph.nodes.map((n) => ({
        ...n, label: lookup.get(n.address)?.displayLabel ?? shortAddress(n.address, 5, 5),
        entity: entities.get(chain, n.address)?.label ?? null, walletId: lookup.get(n.address)?.id ?? null, dev: devs.byAddress.has(n.address),
      }))}
    />
  );
}
