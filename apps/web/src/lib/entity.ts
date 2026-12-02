import "server-only";
import {
  SOL_MINT, USDC_MINT, USDT_MINT, activeHours, buildEntityIndex, judgeTrader, moneyLinks, tokenResults, walletHitRates, measuredScore, summarizeOutcomes, computePortfolio, matchThroughExchange, pnlSeries,
  type RelationshipEdge, type Trade,
} from "@smia/shared";
import { loadActivity, loadMoved } from "./activity";
import { loadDevs } from "./dev-intel";
import { getHoldings } from "./holdings";
import { getQuotes } from "./market";
import { loadOperators } from "./operators";
import { getRepository, getSignalLogRepository } from "./repository";
import { getTokenNames } from "./token-names";

const MAX_MEMBERS = 8;
/** Balances are read for this many wallets of the group at most (2 calls each). */
const MAX_BALANCES = 4;

/** One "entity" = a wallet, or a main wallet together with the wallets it paid. The grouping is an inference. */
export async function loadEntity(address: string) {
  const repo = await getRepository();
  const own = await repo.listRelationships({ chain: "solana", address, limit: 200 });
  const ops = await loadOperators([address, ...own.filter((e) => e.directed && e.from === address).map((e) => e.to)]);
  const main = ops.trails.get(address)?.main ?? address;
  const operator = ops.operators.find((o) => o.main === main) ?? (main === address ? undefined : (await loadOperators([main, address])).operators.find((o) => o.main === main));
  const all = [...new Set([main, address, ...(operator?.members ?? [])])];
  const members = all.slice(0, MAX_MEMBERS);
  const lookup = await repo.lookupWallets("solana", members);

  const trades = new Map<string, Trade[]>();
  const edges: RelationshipEdge[] = [];
  for (const a of members) {
    const id = lookup.get(a)?.id;
    trades.set(a, id ? await repo.listTrades(id, 2000) : []);
    edges.push(...(await repo.listRelationships({ chain: "solana", address: a, limit: 200 })));
  }
  const merged = members.flatMap((a) => trades.get(a)!).sort((x, y) => y.blockTime.localeCompare(x.blockTime));

  const holdings = await Promise.all(members.slice(0, MAX_BALANCES).map(async (a) => ({ address: a, value: await getHoldings(a, trades.get(a)!) })));
  const amounts = new Map<string, number>();
  for (const h of holdings) for (const t of h.value?.tokens ?? []) amounts.set(t.mint, (amounts.get(t.mint) ?? 0) + t.amount);
  const sol = holdings.some((h) => h.value?.sol != null) ? holdings.reduce((n, h) => n + (h.value?.sol ?? 0), 0) : null;

  // Money inside the group is not a counterparty.
  const inside = new Set(all);
  const links = [...new Map(members.flatMap((a) => moneyLinks(a, edges, 200)).map((l) => [`${l.from}|${l.to}`, l])).values()];
  const parties = new Map<string, { address: string; out: number; in: number; count: number; lastAt: string }>();
  for (const l of links) {
    const fromMember = inside.has(l.from), toMember = inside.has(l.to);
    if (fromMember === toMember) continue;
    const other = fromMember ? l.to : l.from;
    const p = parties.get(other) ?? { address: other, out: 0, in: 0, count: 0, lastAt: l.lastAt };
    if (fromMember) p.out += l.sol;
    else p.in += l.sol;
    p.count += l.count;
    if (l.lastAt > p.lastAt) p.lastAt = l.lastAt;
    parties.set(other, p);
  }
  const counterparties = [...parties.values()].sort((a, b) => b.out + b.in - (a.out + a.in)).slice(0, 15);

  const results = members.flatMap((a) => tokenResults(trades.get(a)!).filter((r) => ![SOL_MINT, USDC_MINT, USDT_MINT].includes(r.mint)).map((r) => ({ wallet: a, ...r })))
    .sort((a, b) => (b.pnlSol ?? -Infinity) - (a.pnlSol ?? -Infinity));

  const held = [...amounts].map(([mint, amount]) => ({ mint, amount }));
  const quotes = await getQuotes([SOL_MINT, ...held.map((h) => h.mint)], 30);
  const priced = held.map((h) => {
    const price = quotes.get(h.mint)?.priceUsd ?? null;
    return { ...h, valueUsd: price === null ? null : h.amount * price };
  }).sort((a, b) => (b.valueUsd ?? -1) - (a.valueUsd ?? -1));
  const solPrice = quotes.get(SOL_MINT)?.priceUsd ?? null;
  const solUsd = sol !== null && solPrice !== null ? sol * solPrice : null;
  const totalUsd = priced.reduce((n, h) => n + (h.valueUsd ?? 0), solUsd ?? 0);

  const signals = await getSignalLogRepository().then((r) => r.list(1000)).catch(() => []);
  const measured = walletHitRates(signals, "24h").filter((r) => inside.has(r.address));

  const share = summarizeOutcomes(signals.filter((s) => s.kind === "buy"), "24h").upShare;
  const base = share === null ? null : share / 100;
  const shown = priced.slice(0, 20);
  const names = await getTokenNames([...shown.map((h) => h.mint), ...results.slice(0, 20).map((r) => r.mint), ...merged.slice(0, 500).map((t) => t.tokenMint)]);
  const entities = buildEntityIndex(await repo.listKnownEntities("solana"));
  const others = await repo.lookupWallets("solana", counterparties.map((c) => c.address));
  const mainWallet = await repo.findWallet("solana", main);

  // Everything else that is known about the main wallet. All from stored data.
  const record = mainWallet ? await repo.getWallet(mainWallet.id) : null;
  const activity = record ? (await loadActivity([{ address: main, walletId: record.id }])).get(main) : undefined;
  const moved = (activity ? (await loadMoved()).get(main) : undefined) ?? [];
  const created = (await loadDevs()).byAddress.get(main) ?? [];
  const isExchange = (a: string) => entities.get("solana", a)?.kind === "exchange";
  const exchanges = [...new Set(edges.filter((x) => x.directed && x.to === main && isExchange(x.from)).map((x) => x.from))].slice(0, 3);
  const exchangeEdges = (await Promise.all(exchanges.map((a) => repo.listRelationships({ chain: "solana", address: a, limit: 500 })))).flat();
  const exchangeClues = exchanges.length
    ? matchThroughExchange(main, exchangeEdges, isExchange).slice(0, 5).map((m) => ({ ...m, name: entities.get("solana", m.exchange)?.label ?? "exchange" })) : [];
  const openCost = new Map<string, number>();
  for (const a of members) for (const p of computePortfolio(trades.get(a)!).positions) {
    if (p.openCostBasis.SOL > 0) openCost.set(p.tokenMint, (openCost.get(p.tokenMint) ?? 0) + p.openCostBasis.SOL);
  }
  const recent = members.flatMap((a) => trades.get(a)!.map((x) => ({ ...x, wallet: a }))).sort((x, y) => y.blockTime.localeCompare(x.blockTime)).slice(0, 50);
  const pnl = pnlSeries(members.map((a) => ({ address: a, trades: trades.get(a)! })));
  for (const [mint, identity] of await getTokenNames([...created.map((d) => d.mint), ...recent.map((x) => x.tokenMint), ...pnl.map((x) => x.mint)])) names.set(mint, identity);

  return {
    wallet: record, activity, moved, created, exchangeClues, openCost, recent, pnl,
    operator: operator && operator.funded.length ? operator : null, trail: ops.trails.get(address) ?? null, watched: ops.watched,
    main, address, members, hidden: all.length - members.length, lookup, label: mainWallet?.displayLabel ?? null, grouped: all.length > 1,
    trades: merged, tradesByWallet: trades, record: judgeTrader(merged), results, names,
    holdings: shown, otherHoldings: priced.length - shown.length, unpriced: priced.filter((h) => h.valueUsd === null).length, sol, solUsd,
    totalUsd: sol === null && !priced.length ? null : totalUsd, balancesRead: holdings.filter((h) => h.value).length,
    counterparties: counterparties.map((c) => ({ ...c, service: entities.get("solana", c.address) ?? null, label: others.get(c.address)?.displayLabel ?? null })),
    hours: activeHours(merged),
    // Each wallet is judged on its own; the group shows the one with the most measured signals.
    measured: measuredScore(...((m) => [m?.up ?? 0, m?.measured ?? 0] as const)([...measured].sort((a, b) => b.measured - a.measured)[0]), base),
  };
}
