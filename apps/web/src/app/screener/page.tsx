import type { Metadata } from "next";
import { CHAINS, CHAIN_NAMES, type Chain } from "@smia/shared";
import { loadScreenerData, type ScreenerSortField, type SortDir } from "@/lib/screener";
import { getEvmTokenNames, getTokenNames } from "@/lib/token-names";
import { isEvmChain, makeIdentity, type TokenIdentity, type TokenRecord } from "@smia/shared";
import { EmptyState, PageHeader, Stat } from "@/components/ui";
import { T, TOption } from "@/components/t";
import { getT } from "@/lib/lang-server";
import { ScreenerTable } from "./screener-table";
import { ScreenerPresets } from "./screener-presets";
import Link from "next/link";

export const metadata: Metadata = { title: "Token Screener" };
export const dynamic = "force-dynamic";

function num(sp: Record<string, string | string[] | undefined>, key: string): number | undefined {
  const v = Array.isArray(sp[key]) ? sp[key]?.[0] : sp[key];
  if (!v) return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}
function str(sp: Record<string, string | string[] | undefined>, key: string): string | undefined {
  const v = Array.isArray(sp[key]) ? sp[key]?.[0] : sp[key];
  return v || undefined;
}

export default async function ScreenerPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const t = await getT();
  const filters = {
    q: str(sp, "q"),
    chain: str(sp, "chain") as Chain | undefined,
    minMarketCap: num(sp, "minMcap"),
    maxMarketCap: num(sp, "maxMcap"),
    minLiquidity: num(sp, "minLiq"),
    minVolume: num(sp, "minVol"),
    minBuyerCount: num(sp, "minBuyers"),
    maxAgeDays: num(sp, "maxAge"),
    sort: (str(sp, "sort") ?? "marketCapUsd") as ScreenerSortField,
    dir: (str(sp, "dir") ?? "desc") as SortDir,
  };

  const rows = await loadScreenerData(filters);

  // Resolve token identities for display
  const identities = new Map<string, TokenIdentity>();
  for (const chain of CHAINS) {
    const list = rows.filter((r) => r.token.chain === chain).map((r) => r.token.address);
    if (!list.length) continue;
    for (const [address, id] of isEvmChain(chain) ? await getEvmTokenNames(chain, list) : await getTokenNames(list)) {
      identities.set(`${chain}|${address}`, id);
    }
  }
  const merged = (tok: TokenRecord) => {
    const found = identities.get(`${tok.chain}|${tok.address}`);
    return makeIdentity(tok.address, { symbol: tok.symbol ?? found?.symbol, name: tok.name ?? found?.name, logoUrl: tok.logoUrl ?? found?.logoUrl }, found?.source ?? "registry", tok.lastSeenAt);
  };

  // Stats
  const withMcap = rows.filter((r) => r.marketCapUsd != null);
  const totalLiq = rows.reduce((s, r) => s + (r.liquidityUsd ?? 0), 0);
  const totalBuyers = rows.reduce((s, r) => s + r.earlyBuyerCount, 0);
  const avgMcap = withMcap.length > 0 ? withMcap.reduce((s, r) => s + (r.marketCapUsd ?? 0), 0) / withMcap.length : 0;
  const totalVol = rows.reduce((s, r) => s + (r.volume24hUsd ?? 0), 0);
  const newTokens = rows.filter((r) => r.ageDays <= 7).length;

  return (
    <>
      <PageHeader
        title={<T s={"Token Screener"} />}
        subtitle={<T s={"Filter and sort tokens by market cap, liquidity, volume, early buyers, and age. Click column headers to sort."} />}
      />
      <div className="space-y-5">
        {/* Stats */}
        {rows.length > 0 && (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <Stat label={<T s={"Matching"} />} value={rows.length} hint={<T s={"Token"} />} />
            <Stat label={<T s={"With Market Data"} />} value={withMcap.length} />
            <Stat label={<T s={"Total Liquidity"} />} value={totalLiq > 0 ? `$${fmtCompact(totalLiq)}` : "—"} />
            <Stat label={<T s={"Total Volume"} />} value={totalVol > 0 ? `$${fmtCompact(totalVol)}` : "—"} />
            <Stat label={<T s={"Avg Market Cap"} />} value={avgMcap > 0 ? `$${fmtCompact(avgMcap)}` : "—"} />
            <Stat label={<T s={"New Tokens"} />} value={newTokens} hint={<T s={"< 7 days"} />} />
          </div>
        )}

        {/* Quick Filter Presets */}
        <ScreenerPresets />

        {/* Filter Form */}
        <form method="get" className="card card-pad space-y-3">
          <div className="grid gap-3 sm:grid-cols-[1.5fr_140px_140px_140px]">
            <div>
              <label className="label" htmlFor="s-q"><T s={"Search"} /></label>
              <input id="s-q" name="q" defaultValue={filters.q ?? ""} className="input" placeholder={t("Token name, symbol or address")} />
            </div>
            <div>
              <label className="label" htmlFor="s-chain"><T s={"Chain"} /></label>
              <select id="s-chain" name="chain" defaultValue={filters.chain ?? ""} className="input">
                <TOption value="" s={"All"} />
                {CHAINS.map((c) => <option key={c} value={c}>{CHAIN_NAMES[c]}</option>)}
              </select>
            </div>
            <div>
              <label className="label" htmlFor="s-sort"><T s={"Sort by"} /></label>
              <select id="s-sort" name="sort" defaultValue={filters.sort} className="input">
                <TOption value="marketCapUsd" s={"Market Cap"} />
                <TOption value="fdvUsd" s={"FDV"} />
                <TOption value="liquidityUsd" s={"Liquidity"} />
                <TOption value="volume24hUsd" s={"Volume 24h"} />
                <TOption value="priceUsd" s={"Price"} />
                <TOption value="earlyBuyerCount" s={"Early Buyers"} />
                <TOption value="ageDays" s={"Age"} />
                <TOption value="intakeCount" s={"Intakes"} />
              </select>
            </div>
            <div>
              <label className="label" htmlFor="s-dir"><T s={"Direction"} /></label>
              <select id="s-dir" name="dir" defaultValue={filters.dir} className="input">
                <TOption value="desc" s={"High to Low"} />
                <TOption value="asc" s={"Low to High"} />
              </select>
            </div>
          </div>

          {/* Advanced filters row */}
          <details className="group">
            <summary className="cursor-pointer text-sm text-accent hover:underline"><T s={"Advanced Filters"} /></summary>
            <div className="mt-3 grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
              <div>
                <label className="label" htmlFor="s-minMcap"><T s={"Min Market Cap"} /></label>
                <input id="s-minMcap" name="minMcap" type="number" min={0} step="any" defaultValue={filters.minMarketCap ?? ""} className="input" placeholder="$0" />
              </div>
              <div>
                <label className="label" htmlFor="s-maxMcap"><T s={"Max Market Cap"} /></label>
                <input id="s-maxMcap" name="maxMcap" type="number" min={0} step="any" defaultValue={filters.maxMarketCap ?? ""} className="input" placeholder={t("No limit")} />
              </div>
              <div>
                <label className="label" htmlFor="s-minLiq"><T s={"Min Liquidity"} /></label>
                <input id="s-minLiq" name="minLiq" type="number" min={0} step="any" defaultValue={filters.minLiquidity ?? ""} className="input" placeholder="$0" />
              </div>
              <div>
                <label className="label" htmlFor="s-minVol"><T s={"Min Volume 24h"} /></label>
                <input id="s-minVol" name="minVol" type="number" min={0} step="any" defaultValue={filters.minVolume ?? ""} className="input" placeholder="$0" />
              </div>
              <div>
                <label className="label" htmlFor="s-minBuyers"><T s={"Min Early Buyers"} /></label>
                <input id="s-minBuyers" name="minBuyers" type="number" min={0} step={1} defaultValue={filters.minBuyerCount ?? ""} className="input" placeholder="0" />
              </div>
              <div>
                <label className="label" htmlFor="s-maxAge"><T s={"Max Age (days)"} /></label>
                <input id="s-maxAge" name="maxAge" type="number" min={0} step={1} defaultValue={filters.maxAgeDays ?? ""} className="input" placeholder={t("No limit")} />
              </div>
            </div>
          </details>

          <div className="flex gap-2">
            <button className="btn btn-primary" type="submit"><T s={"Apply"} /></button>
            <Link href="/screener" className="btn btn-ghost"><T s={"Reset"} /></Link>
          </div>
        </form>

        {/* Results */}
        {rows.length === 0 ? (
          <EmptyState title={<T s={"No tokens match the screener filters"} />}>
            <T s={"Try widening your filter criteria or add more tokens."} />
          </EmptyState>
        ) : (
          <ScreenerTable
            rows={rows.map((r) => ({
              id: r.token.id,
              chain: r.token.chain,
              address: r.token.address,
              identity: merged(r.token),
              priceUsd: r.priceUsd,
              marketCapUsd: r.marketCapUsd,
              liquidityUsd: r.liquidityUsd,
              volume24hUsd: r.volume24hUsd,
              fdvUsd: r.fdvUsd,
              earlyBuyerCount: r.earlyBuyerCount,
              ageDays: r.ageDays,
              intakeCount: r.token.intakeCount,
            }))}
            sort={filters.sort}
            dir={filters.dir}
          />
        )}
      </div>
    </>
  );
}

function fmtCompact(n: number): string {
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return n.toFixed(0);
}
