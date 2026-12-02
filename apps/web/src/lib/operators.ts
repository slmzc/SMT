import "server-only";
import {
  FUNDED_SOURCE, MAIN_TAG, buildEntityIndex, buildOperators, listMainWallets, serviceLikeSenders, traceMain,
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

  const hubs = serviceLikeSenders(edges);
  const isService = (a: string) => entities.has("solana", a) || hubs.has(a);
  // Possible relays and mains that are saved wallets: their trades decide whether to look further back, and count in the record.
  const senders = [...new Set(edges.filter((e) => e.directed && wanted.includes(e.to)).map((e) => e.from))].filter((a) => !trades.has(a) && !isService(a)).slice(0, 60);
  const senderLookup = await repo.lookupWallets("solana", senders);
  await Promise.all(senders.filter((a) => senderLookup.has(a)).map((a) => read(a, senderLookup.get(a)!.id)));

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
  const mainLookup = await repo.lookupWallets("solana", mainAddresses);
  await Promise.all(mainAddresses.filter((a) => mainLookup.has(a)).map((a) => read(a, mainLookup.get(a)!.id)));

  const operators: Operator[] = buildOperators(wanted, trails, (a) => trades.get(a) ?? []);
  const operatorOf = new Map(operators.flatMap((o) => o.members.map((a) => [a, o] as const)));
  return { trails, operators, operatorOf, watched: new Set(mains.map((m) => m.address)), newWallets: new Set(funded.map((e) => e.address)) };
}

export { MAIN_TAG };
