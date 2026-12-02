import "server-only";
import {
  FUNDED_SOURCE, FUNDING_RULE, MAIN_TAG, buildEntityIndex, buildOperators, listMainWallets, serviceLikeSenders, traceMain,
  type Operator, type RelationshipEdge, type Trade, type Trail,
} from "@smia/shared";
import { getRepository } from "./repository";

const MAX_WALLETS = 120;

/**
 * The main wallet behind each of the given wallets, and the record of each main together with what it paid.
 * Stored data only (no provider calls). `before` = each wallet's first buy, when the caller knows it.
 */
export async function loadOperators(addresses: readonly string[], before: ReadonlyMap<string, string> = new Map()) {
  const repo = await getRepository();
  const wanted = [...new Set(addresses)].slice(0, MAX_WALLETS);
  const [entityList, funded, mains] = await Promise.all([
    repo.listKnownEntities("solana"), repo.listDiscoveryEvents({ sources: [FUNDED_SOURCE], limit: 2000 }), listMainWallets(repo),
  ]);
  const entities = buildEntityIndex(entityList);
  const lookup = await repo.lookupWallets("solana", wanted);
  const edges: RelationshipEdge[] = [];
  const trades = new Map<string, Trade[]>();
  const read = async (address: string, id: string) => {
    const [t, rel] = await Promise.all([repo.listTrades(id, 1000), repo.listRelationships({ chain: "solana", address, limit: 100 })]);
    trades.set(address, t);
    edges.push(...rel);
  };
  for (let i = 0; i < wanted.length; i += 10) {
    await Promise.all(wanted.slice(i, i + 10).map((a) => (lookup.has(a) ? read(a, lookup.get(a)!.id) : Promise.resolve())));
  }

  // The wallets behind them, one step at a time as far as the trail goes. Their trades say whether to look further back.
  const walked = new Set(wanted);
  let frontier = wanted;
  for (let step = 0; step < FUNDING_RULE.maxSteps; step++) {
    const next = [...new Set(edges.filter((e) => e.directed && frontier.includes(e.to) && (e.totalSol ?? 0) >= FUNDING_RULE.minSol && !entities.has("solana", e.from)).map((e) => e.from))]
      .filter((a) => !walked.has(a)).slice(0, 80);
    if (!next.length) break;
    next.forEach((a) => walked.add(a));
    const saved = await repo.lookupWallets("solana", next);
    for (let i = 0; i < next.length; i += 10) {
      await Promise.all(next.slice(i, i + 10).map(async (a) => {
        if (saved.has(a)) await read(a, saved.get(a)!.id);
        else edges.push(...(await repo.listRelationships({ chain: "solana", address: a, limit: 100 })));
      }));
    }
    frontier = next;
  }
  const hubs = serviceLikeSenders([...new Map(edges.map((e) => [`${e.type}|${e.from}|${e.to}`, e])).values()]);
  const isService = (a: string) => entities.has("solana", a) || hubs.has(a);

  const trails = new Map<string, Trail>();
  for (const address of wanted) {
    const firstBuy = before.get(address) ?? trades.get(address)?.filter((t) => t.side === "buy").map((t) => t.blockTime).sort()[0] ?? null;
    const t = traceMain(address, edges, { before: firstBuy, isService, isRelay: (a) => !(trades.get(a)?.length) }, hubs);
    if (t) trails.set(address, t);
  }
  // A payment seen while watching a main wallet is direct knowledge and wins over the reconstruction.
  for (const e of funded) {
    const main = String(e.event.metadata?.main ?? "");
    if (!main || !wanted.includes(e.address)) continue;
    trails.set(e.address, { main, path: [main, e.address], sol: Number(e.event.metadata?.sol) || 0, at: String(e.event.metadata?.at ?? e.event.seenAt), firstMoney: false });
  }

  const mainAddresses = [...new Set([...trails.values()].map((t) => t.main))].filter((a) => !trades.has(a));
  // A main already read above is not read twice.
  const mainLookup = await repo.lookupWallets("solana", mainAddresses);
  await Promise.all(mainAddresses.filter((a) => mainLookup.has(a)).map((a) => read(a, mainLookup.get(a)!.id)));

  const operators: Operator[] = buildOperators(wanted, trails, (a) => trades.get(a) ?? []);
  const operatorOf = new Map(operators.flatMap((o) => o.members.map((a) => [a, o] as const)));
  return { trails, operators, operatorOf, watched: new Set(mains.map((m) => m.address)), newWallets: new Set(funded.map((e) => e.address)) };
}

export { MAIN_TAG };
