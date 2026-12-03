import { nativeSymbol } from "./evm";
import type { RelationshipEdge, RelationshipType } from "./relationships";

/**
 * A one-wallet-in-the-middle view of stored relationship edges for people who are not analysts:
 * who sent it money (left), who it sent money to (right), and weaker shared links (below).
 * It adds no inference of its own, and no sentence claims that two wallets share an owner.
 */
export type FlowSide = "in" | "out" | "shared";
export type EvidenceStrength = "weak" | "moderate" | "strong";

export interface FlowNode {
  address: string;
  side: FlowSide;
  /** Money moved both ways between this address and the centre. */
  bothWays: boolean;
  types: RelationshipType[];
  sentences: string[];
  totalSol: number | null;
  confidence: number;
  strength: EvidenceStrength;
  evidenceCount: number;
  firstAt: string;
  lastAt: string;
  viaInfrastructure: boolean;
  isSynthetic: boolean;
}

export interface FlowGraph {
  focus: string;
  nodes: FlowNode[];
  hidden: Record<FlowSide, number>;
}

export const strengthOf = (confidence: number): EvidenceStrength => (confidence >= 0.45 ? "strong" : confidence >= 0.25 ? "moderate" : "weak");

const times = (n: number) => (n === 1 ? "once" : `${n} times`);
const sol = (v: number | null, chain: string) => (v === null ? "" : ` (${v >= 100 ? v.toFixed(1) : v.toFixed(3)} ${nativeSymbol(chain)} in total)`);

function sentence(e: RelationshipEdge, focus: string): string {
  const fromFocus = e.from === focus;
  switch (e.type) {
    case "funding":
      return fromFocus ? `This wallet sent it its earliest observed funds${sol(e.totalSol, e.chain)}.` : `It sent this wallet its earliest observed funds${sol(e.totalSol, e.chain)}.`;
    case "transfer":
      return fromFocus ? `This wallet sent it value ${times(e.evidenceCount)}${sol(e.totalSol, e.chain)}.` : `It sent this wallet value ${times(e.evidenceCount)}${sol(e.totalSol, e.chain)}.`;
    case "shared_counterparty":
      return "Both dealt with the same third address. This is common between strangers.";
    case "shared_token":
      return "Both traded some of the same tokens. This is very common.";
  }
}

/** The address with the most relationships (ties: alphabetical), for a first view. */
export function pickFocus(edges: readonly RelationshipEdge[], preferNot: (address: string) => boolean = () => false): string | null {
  const degree = new Map<string, number>();
  for (const e of edges) for (const a of [e.from, e.to]) degree.set(a, (degree.get(a) ?? 0) + 1);
  const sorted = [...degree].sort((a, b) => Number(preferNot(a[0])) - Number(preferNot(b[0])) || b[1] - a[1] || a[0].localeCompare(b[0]));
  return sorted[0]?.[0] ?? null;
}

export function buildFlowGraph(edges: readonly RelationshipEdge[], focus: string, perSide = 8): FlowGraph {
  const grouped = new Map<string, RelationshipEdge[]>();
  for (const e of edges) {
    if (e.from !== focus && e.to !== focus) continue;
    const other = e.from === focus ? e.to : e.from;
    if (other === focus) continue;
    grouped.set(other, [...(grouped.get(other) ?? []), e]);
  }
  const all: FlowNode[] = [...grouped].map(([address, list]) => {
    const directed = list.filter((e) => e.directed);
    const incoming = directed.filter((e) => e.to === focus);
    const outgoing = directed.filter((e) => e.from === focus);
    const weight = (l: RelationshipEdge[]) => l.reduce((n, e) => n + (e.totalSol ?? 0), 0);
    const side: FlowSide = !directed.length ? "shared" : !outgoing.length ? "in" : !incoming.length ? "out" : weight(incoming) > weight(outgoing) ? "in" : "out";
    const confidence = Math.max(...list.map((e) => e.confidence));
    // A first funding is usually also one of the transfers: per direction take the larger total, never both added.
    const amounts = [incoming, outgoing].flatMap((l) => {
      const v = l.flatMap((e) => (e.totalSol === null ? [] : [e.totalSol]));
      return v.length ? [Math.max(...v)] : [];
    });
    return {
      address, side, bothWays: incoming.length > 0 && outgoing.length > 0,
      types: [...new Set(list.map((e) => e.type))],
      sentences: [...list].sort((a, b) => Number(b.directed) - Number(a.directed)).map((e) => sentence(e, focus)),
      totalSol: amounts.length ? amounts.reduce((a, b) => a + b, 0) : null,
      confidence, strength: strengthOf(confidence),
      evidenceCount: list.reduce((n, e) => n + e.evidenceCount, 0),
      firstAt: list.map((e) => e.firstSeen).sort()[0]!,
      lastAt: list.map((e) => e.lastSeen).sort().at(-1)!,
      viaInfrastructure: list.some((e) => e.viaInfrastructure),
      isSynthetic: list.every((e) => e.isSynthetic),
    };
  });
  all.sort((a, b) => b.confidence - a.confidence || b.evidenceCount - a.evidenceCount || a.address.localeCompare(b.address));
  const hidden: Record<FlowSide, number> = { in: 0, out: 0, shared: 0 };
  const count: Record<FlowSide, number> = { in: 0, out: 0, shared: 0 };
  const nodes = all.filter((n) => {
    if (count[n.side] < perSide) {
      count[n.side] += 1;
      return true;
    }
    hidden[n.side] += 1;
    return false;
  });
  return { focus, nodes, hidden };
}
