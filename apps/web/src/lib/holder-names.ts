import "server-only";
import {
  AUTO_LABEL_SOURCE, BUILTIN_ENTITIES, MANUAL_LABEL_SOURCE, LABEL_SOURCE_RANK, autoLabelFor, buildEntityIndex, classifyHolder, isEntityLabelRepository, labelKey, poolName, trimHolders,
  type Chain, type EntityLabelRecord, type HoldersData, type NamedHolder, type NamedLabel, type PoolInfo,
} from "@smia/shared";
import { toMarketPairs } from "./cross-chain";
import { logger } from "./logger";
import { getMarketSwitches } from "./market-switches";
import { getRepository } from "./repository";
import { getSettingValues } from "./runtime-settings";
import type { DexPair } from "./dexscreener-market";

const norm = (chain: string, a: string) => (chain === "solana" ? a : a.toLowerCase());

/** How many holders / early buyers to list besides exchanges and pools (Settings). */
export async function getListLimits(): Promise<{ holders: number; buyers: number }> {
  try {
    const v = await getSettingValues();
    return { holders: Math.round(v.holdersShown ?? 10), buyers: Math.round(v.buyersShown ?? 20) };
  } catch {
    return { holders: 10, buyers: 20 };
  }
}

/**
 * The names the app already holds for these addresses: stored labels (the strongest source wins, a retracted one counts for
 * nothing), then the built-in and registry entities. Nothing is read from a provider.
 */
export async function savedNames(chain: Chain, addresses: readonly string[]): Promise<Map<string, NamedLabel>> {
  const out = new Map<string, NamedLabel>();
  if (!addresses.length) return out;
  try {
    const repo = await getRepository();
    const want = new Set(addresses.map((a) => norm(chain, a)));
    const [labels, known] = await Promise.all([
      isEntityLabelRepository(repo) ? repo.listEntityLabels({ chain, limit: 20000 }) : Promise.resolve([] as EntityLabelRecord[]),
      repo.listKnownEntities(chain),
    ]);
    const best = new Map<string, EntityLabelRecord>();
    for (const r of labels) {
      if (!want.has(norm(chain, r.address))) continue;
      const cur = best.get(r.address);
      if (!cur || LABEL_SOURCE_RANK[r.sourceClass] > LABEL_SOURCE_RANK[cur.sourceClass] || (r.sourceClass === cur.sourceClass && r.confidence > cur.confidence)) best.set(r.address, r);
    }
    const index = buildEntityIndex(known, BUILTIN_ENTITIES);
    for (const a of addresses) {
      const rec = best.get(norm(chain, a));
      if (rec) { out.set(a, { label: rec.label, category: rec.category, source: rec.source, sourceId: rec.sourceId }); continue; }
      const e = index.get(chain, norm(chain, a));
      if (e && !e.source.startsWith("label:")) out.set(a, { label: e.label, category: e.kind, source: e.source, sourceId: "" });
    }
  } catch (e) {
    logger.warn("holder names: stored names unavailable", { error: e instanceof Error ? e.name : "error" });
  }
  return out;
}

const poolCache = ((globalThis as { __smiaPools?: Map<string, { at: number; pools: Map<string, PoolInfo> }> }).__smiaPools ??= new Map());

/** The token's own pools according to DexScreener: pool address → name. Keyless, one request, cached for a few minutes. */
export async function poolsOf(chain: Chain, token: string): Promise<Map<string, PoolInfo>> {
  const key = `${chain}|${norm(chain, token)}`;
  const hit = poolCache.get(key);
  if (hit && Date.now() - hit.at < 5 * 60_000) return hit.pools;
  const pools = new Map<string, PoolInfo>();
  try {
    if (!(await getMarketSwitches()).dexscreener) return pools;
    const res = await fetch(`https://api.dexscreener.com/latest/dex/tokens/${encodeURIComponent(token)}`, { headers: { accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(String(res.status));
    const body = (await res.json()) as { pairs?: (DexPair & { labels?: string[] })[] | null };
    const chainOf = new Map(toMarketPairs(body.pairs ?? []).map((m, i) => [i, m] as const));
    (body.pairs ?? []).forEach((p, i) => {
      const m = chainOf.get(i);
      if (!m || m.chain !== chain || !p.pairAddress) return;
      const own = (p.baseToken?.address ?? "").toLowerCase() === token.toLowerCase() || (p.quoteToken?.address ?? "").toLowerCase() === token.toLowerCase();
      if (!own) return;
      const quote = (p.baseToken?.address ?? "").toLowerCase() === token.toLowerCase() ? p.quoteToken?.symbol ?? "" : p.baseToken?.symbol ?? "";
      const { name, dex } = poolName(p.dexId ?? "", p.labels ?? [], quote);
      pools.set(norm(chain, p.pairAddress), { name, dex, pair: p.pairAddress });
    });
  } catch (e) {
    logger.warn("holder names: pools unavailable", { error: e instanceof Error ? e.message : "error" });
    return pools;
  }
  poolCache.set(key, { at: Date.now(), pools });
  if (poolCache.size > 200) poolCache.delete(poolCache.keys().next().value as string);
  return pools;
}

/** Addresses whose name from the holders list was removed by the person (and nothing else names them): they stay unnamed. */
async function removedNames(chain: Chain, addresses: readonly string[]): Promise<Set<string>> {
  try {
    const repo = await getRepository();
    if (!isEntityLabelRepository(repo)) return new Set();
    const want = new Set(addresses.map((a) => norm(chain, a)));
    const mine = (await repo.listEntityLabels({ chain, includeRetracted: true, limit: 20000 })).filter((r) => want.has(norm(chain, r.address)) && (r.source === AUTO_LABEL_SOURCE || r.source === MANUAL_LABEL_SOURCE));
    const active = new Set(mine.filter((r) => r.status === "active").map((r) => norm(chain, r.address)));
    return new Set(mine.filter((r) => r.status === "retracted" && !active.has(norm(chain, r.address))).map((r) => norm(chain, r.address)));
  } catch {
    return new Set();
  }
}

/** Classifies a list of holders from stored names and, when given, the token's pools. A name the person removed is not brought back by a tag or pool match. */
export async function nameHolders(chain: Chain, data: HoldersData, pools?: ReadonlyMap<string, PoolInfo>): Promise<NamedHolder[]> {
  const addresses = data.holders.map((h) => h.address);
  const [saved, removed] = await Promise.all([savedNames(chain, addresses), removedNames(chain, addresses)]);
  return data.holders.map((h) => {
    const gone = removed.has(norm(chain, h.address)) && !saved.has(h.address);
    return classifyHolder(gone ? { ...h, tag: null } : h, { saved: saved.get(h.address) ?? null, pool: gone ? null : pools?.get(norm(chain, h.address)) ?? null });
  });
}

/**
 * Saves the automatic names found in a read. An address that already has any record from this source (even a retracted one:
 * the person removed it) or any active label is left alone, so nothing a person decided is overwritten or brought back.
 */
export async function saveAutoLabels(chain: Chain, token: string, rows: readonly NamedHolder[], pools: ReadonlyMap<string, PoolInfo>): Promise<number> {
  try {
    const repo = await getRepository();
    if (!isEntityLabelRepository(repo)) return 0;
    const now = new Date();
    const records = rows.flatMap((r) => {
      if (r.basis === "saved") return [];
      const rec = autoLabelFor(chain, r, pools.get(norm(chain, r.holder.address)), token, now);
      return rec ? [rec] : [];
    });
    if (!records.length) return 0;
    const existing = await repo.listEntityLabels({ chain, includeRetracted: true, limit: 20000 });
    const taken = new Set(existing.filter((e) => e.source === AUTO_LABEL_SOURCE || e.status === "active").map((e) => norm(chain, e.address)));
    const fresh = records.filter((r) => !taken.has(norm(chain, r.address)) && !existing.some((e) => labelKey(e) === labelKey(r)));
    if (!fresh.length) return 0;
    await repo.applyLabelChanges({
      records: fresh,
      history: fresh.map((r) => ({ chain: r.chain, address: r.address, source: r.source, sourceId: r.sourceId, action: "created" as const, actor: "auto", note: "Named from a holders list", before: null, after: r, at: now.toISOString() })),
    });
    return fresh.length;
  } catch (e) {
    logger.warn("holder names: automatic labels not saved", { error: e instanceof Error ? e.message : "error" });
    return 0;
  }
}

/** After a holders read: name them, save the automatic names, keep every exchange and pool and only the first N others. */
export async function nameAndTrim(chain: Chain, token: string, data: HoldersData): Promise<HoldersData> {
  const pools = await poolsOf(chain, token);
  const rows = await nameHolders(chain, data, pools);
  await saveAutoLabels(chain, token, rows, pools);
  const { holders } = await getListLimits();
  return trimHolders(data, rows, holders);
}
