/**
 * Money sent into an exchange cannot be followed. Sometimes a very similar amount leaves the same exchange shortly
 * afterwards: that is a WEAK clue that the two wallets belong together, nothing more. Only unambiguous matches are
 * reported.
 */
import { SOL_MINT } from "./analytics";
import type { RelationshipEdge } from "./relationships";

export const EXCHANGE_MATCH = { minSol: 1, hours: 6, minShare: 0.97 } as const;
export interface ExchangeMatch { from: string; exchange: string; sentSol: number; sentAt: string; receivedSol: number; receivedAt: string }

const sends = (edges: readonly RelationshipEdge[]) => {
  const seen = new Set<string>();
  return edges.filter((e) => e.directed).flatMap((e) => e.evidence
    .filter((v) => v.asset === SOL_MINT && v.amount >= EXCHANGE_MATCH.minSol)
    .map((v) => ({ from: e.from, to: e.to, sol: v.amount, at: v.blockTime, signature: v.signature })))
    .filter((t) => !seen.has(`${t.signature}|${t.from}|${t.to}`) && Boolean(seen.add(`${t.signature}|${t.from}|${t.to}`)));
};

/** Possible senders behind money that `address` withdrew from a known exchange. */
export function matchThroughExchange(address: string, edges: readonly RelationshipEdge[], isExchange: (a: string) => boolean): ExchangeMatch[] {
  const all = sends(edges);
  const out: ExchangeMatch[] = [];
  for (const w of all.filter((t) => t.to === address && isExchange(t.from))) {
    const candidates = all.filter((d) => {
      const wait = Date.parse(w.at) - Date.parse(d.at);
      return d.to === w.from && d.from !== address && !isExchange(d.from) && wait >= 0 && wait <= EXCHANGE_MATCH.hours * 3_600_000
        && w.sol <= d.sol && w.sol >= d.sol * EXCHANGE_MATCH.minShare;
    });
    if (new Set(candidates.map((c) => c.from)).size !== 1) continue;
    const d = candidates[0]!;
    out.push({ from: d.from, exchange: w.from, sentSol: d.sol, sentAt: d.at, receivedSol: w.sol, receivedAt: w.at });
  }
  return out;
}
