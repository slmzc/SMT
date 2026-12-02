import "server-only";
import {
  WINNER_SOURCE, buildEntityIndex, findTeams, judgeTrader, shortAddress, suggestTokens,
  type RelationshipEdge, type Trade, type TraderRecord,
} from "@smia/shared";
import { buildNetworkView } from "./network-view";
import { getRepository, getTokenRepository } from "./repository";
import { getTokenNames } from "./token-names";

/** Wallets read for the team and record analysis (winners first), to bound the page's work. */
const MAX_WALLETS = 80;
const BATCH = 10;

/** Everything on the winners page, calculated from stored data only (no provider calls except token names). */
export async function loadWinnerIntel() {
  const repo = await getRepository();
  const [winnerEvents, buyerEvents] = await Promise.all([
    repo.listDiscoveryEvents({ sources: [WINNER_SOURCE], limit: 2000 }),
    repo.listDiscoveryEvents({ sources: ["early-buyers"], limit: 2000 }),
  ]);
  const winnerSet = new Set(winnerEvents.map((e) => e.address));
  const addresses = [...new Set([...winnerSet, ...buyerEvents.map((e) => e.address)])].slice(0, MAX_WALLETS);
  const lookup = await repo.lookupWallets("solana", addresses);
  const entities = buildEntityIndex(await repo.listKnownEntities("solana"));

  const wallets: { address: string; trades: Trade[] }[] = [];
  const edges: RelationshipEdge[] = [];
  for (let i = 0; i < addresses.length; i += BATCH) {
    await Promise.all(addresses.slice(i, i + BATCH).map(async (address) => {
      const w = lookup.get(address);
      if (!w || w.status === "excluded" || entities.has("solana", address)) return;
      const [trades, rel] = await Promise.all([repo.listTrades(w.id, 2000), repo.listRelationships({ chain: "solana", address, limit: 100 })]);
      wallets.push({ address, trades });
      edges.push(...rel);
    }));
  }
  wallets.sort((a, b) => a.address.localeCompare(b.address));
  const unique = [...new Map(edges.map((e) => [`${e.type}|${e.from}|${e.to}`, e])).values()];

  const records = new Map<string, TraderRecord>(wallets.map((w) => [w.address, judgeTrader(w.trades)]));
  const analyzed = new Set([...winnerEvents, ...buyerEvents].map((e) => String(e.event.metadata?.mint ?? "")).filter(Boolean));
  const registry = await getTokenRepository().then((r) => r.listTokens({ chain: "solana", status: "all", pageSize: 100 })).then((p) => p.items.map((t) => t.address)).catch(() => []);
  const next = suggestTokens(wallets.filter((w) => winnerSet.has(w.address)), new Set([...analyzed, ...registry]));

  const names = await getTokenNames([...analyzed, ...next.map((n) => n.mint)]);
  const nameOf = (a: string) => entities.get("solana", a)?.label ?? lookup.get(a)?.displayLabel ?? shortAddress(a, 4, 4);
  const found = findTeams(wallets, unique, {
    isService: (a) => entities.has("solana", a), nameOf, tokenName: (m) => names.get(m)?.symbol ?? shortAddress(m, 4, 4),
  });
  const hubs = new Set(found.hubs);
  const teams = await Promise.all(found.teams.slice(0, 8).map(async (team) => {
    const members = team.members.slice(0, 30);
    const view = await buildNetworkView(
      members.map((address) => ({ address })),
      unique.filter((e) => !hubs.has(e.from) && !hubs.has(e.to)),
      new Map(members.map((a) => [a, { verdict: winnerSet.has(a) ? "winner" as const : null, detail: winnerSet.has(a) ? ["Has a recorded winning trade."] : ["No large win recorded."] }])),
      team.pairs.map((p) => ({ a: p.a, b: p.b, note: p.clues.map((c) => c.text).join(" ") })),
    );
    return { ...team, winners: team.members.filter((a) => winnerSet.has(a)).length, view };
  }));
  const teamOf = new Map(teams.flatMap((t, i) => t.members.map((a) => [a, i + 1] as const)));

  return { winnerEvents, lookup, names, records, teams, teamOf, next, nameOf, hubCount: hubs.size, checked: wallets.length };
}
