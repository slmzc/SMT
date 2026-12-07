/**
 * Fund Flow data loader: builds a Sankey-style flow graph from stored relationship edges.
 * Shows how SOL/native flows between wallets associated with a specific token or wallet.
 */
import type { RelationshipEdge, Chain } from "@smia/shared";
import type { FlowEdge, FlowNodeInfo, FundFlowData } from "@/components/viz/fund-flow";
import { getRepository } from "./repository";

/** Build a fund flow data structure from relationship edges centered on a focus wallet. */
export function buildFundFlowFromEdges(
  edges: readonly RelationshipEdge[],
  focus: string,
  walletLabels: Record<string, string>,
  unit = "SOL",
): FundFlowData {
  if (!edges.length) return { nodes: [], edges: [], unit };

  // Collect unique addresses and assign layers based on direction from focus
  const addressSet = new Set<string>();
  for (const e of edges) { addressSet.add(e.from); addressSet.add(e.to); }

  // Layer assignment: 0 = sources (send to focus), 1 = focus, 2 = destinations (focus sends to)
  const layers = new Map<string, number>();
  layers.set(focus, 1);
  const inflow = new Map<string, number>();
  const outflow = new Map<string, number>();

  for (const e of edges) {
    if (e.from === focus && e.to !== focus) {
      layers.set(e.to, 2);
    } else if (e.to === focus && e.from !== focus) {
      layers.set(e.from, 0);
    } else if (e.from !== focus && e.to !== focus) {
      // Edge between non-focus wallets: assign based on what we know
      if (!layers.has(e.from)) layers.set(e.from, layers.has(e.to) && (layers.get(e.to)! >= 2) ? 2 : 0);
      if (!layers.has(e.to)) layers.set(e.to, layers.has(e.from) && (layers.get(e.from)! <= 0) ? 0 : 2);
    }
  }

  // Compute totals per address
  for (const e of edges) {
    const amount = e.totalSol ?? 0;
    outflow.set(e.from, (outflow.get(e.from) ?? 0) + amount);
    inflow.set(e.to, (inflow.get(e.to) ?? 0) + amount);
  }

  const nodes: FlowNodeInfo[] = [...addressSet].map((addr) => ({
    address: addr,
    label: walletLabels[addr] || undefined,
    layer: layers.get(addr) ?? 1,
    totalIn: inflow.get(addr) ?? 0,
    totalOut: outflow.get(addr) ?? 0,
  }));

  // Sort within each layer by flow volume
  nodes.sort((a, b) => a.layer - b.layer || Math.max(b.totalIn, b.totalOut) - Math.max(a.totalIn, a.totalOut));

  const flowEdges: FlowEdge[] = edges
    .filter((e) => (e.totalSol ?? 0) > 0)
    .map((e) => ({
      from: e.from,
      to: e.to,
      amount: e.totalSol ?? 0,
      unit,
      kind: e.type === "funding" ? "funding" as const : e.type === "transfer" ? "transfer" as const : "other" as const,
      at: e.firstSeen,
    }))
    .sort((a, b) => b.amount - a.amount);

  return { nodes, edges: flowEdges, unit };
}

/** Load fund flow data for a specific wallet. */
export async function loadWalletFundFlow(walletId: string): Promise<{ data: FundFlowData; walletAddress: string } | null> {
  const repo = await getRepository();
  const wallet = await repo.getWallet(walletId);
  if (!wallet) return null;

  const edges = (await repo.listRelationships({ chain: wallet.chain, address: wallet.address, limit: 100 })).filter((e) => e.directed);
  const walletLabels: Record<string, string> = {};
  walletLabels[wallet.address] = wallet.displayLabel || wallet.address;

  // Fetch labels for related wallets
  const related = new Set<string>();
  for (const e of edges) { related.add(e.from); related.add(e.to); }
  related.delete(wallet.address);
  for (const addr of related) {
    const found = await repo.findWallet(wallet.chain, addr);
    if (found?.displayLabel) walletLabels[addr] = found.displayLabel;
  }

  const data = buildFundFlowFromEdges(edges, wallet.address, walletLabels);
  return { data, walletAddress: wallet.address };
}
