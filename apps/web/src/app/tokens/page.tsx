import Link from "next/link";
import { CHAINS, CHAIN_NAMES } from "@smia/shared";
import type { Metadata } from "next";
import { TokenCard } from "@/components/token-card";
import { ChainMark, ChainTag } from "@/components/chain-tag";
import { getEvmTokenNames, getTokenNames } from "@/lib/token-names";
import { isEvmChain, makeIdentity, type TokenIdentity, type Chain, type TokenRecord, type TokenStatus } from "@smia/shared";
import { getTokenGroupRepository, getTokenRepository } from "@/lib/repository";
import { AddTokenForm } from "@/components/add-token-form";
import { Badge, EmptyState, PageHeader, Stat } from "@/components/ui";
import { formatDateTime, formatSupply } from "@/lib/format";
import { getTokenSupplies } from "@/lib/token-supply";
import { T, TOption } from "@/components/t";
import { LiveRefresh } from "@/components/live-refresh";

export const metadata: Metadata = { title: "Token Intelligence" };
export const dynamic = "force-dynamic";

function one(sp: Record<string, string | string[] | undefined>, key: string) {
  const value = Array.isArray(sp[key]) ? sp[key]?.[0] : sp[key];
  return value ?? "";
}

/** A displayable row: either a single token or a group of cross-chain tokens. */
interface DisplayRow {
  key: string;
  /** The "primary" token for linking/display (most recent or first). */
  primary: TokenRecord;
  /** All tokens in this row (1 for ungrouped, N for grouped). */
  members: TokenRecord[];
  chains: Chain[];
  totalIntakes: number;
  latestSeen: string;
  groupId: string | null;
}

export default async function TokensPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const q = {
    q: one(sp, "q") || undefined,
    chain: (one(sp, "chain") || undefined) as Chain | undefined,
    status: (one(sp, "status") || "active") as TokenStatus | "all",
    page: Number(one(sp, "page") || 1) || 1,
  };
  const data = await (await getTokenRepository()).listTokens(q);
  const supplies = await getTokenSupplies(data.items.filter((t) => t.chain === "solana").map((t) => t.address));
  // Names and icons by chain; keyed "<chain>|<address>" because one address can be two tokens.
  const identities = new Map<string, TokenIdentity>();
  for (const chain of CHAINS) {
    const list = data.items.filter((t) => t.chain === chain).map((t) => t.address);
    if (!list.length) continue;
    for (const [address, id] of isEvmChain(chain) ? await getEvmTokenNames(chain, list) : await getTokenNames(list)) identities.set(`${chain}|${address}`, id);
  }
  // The stored research record wins; looked-up names and icons fill what it lacks.
  const merged = (t: TokenRecord) => {
    const found = identities.get(`${t.chain}|${t.address}`);
    return makeIdentity(t.address, { symbol: t.symbol ?? found?.symbol, name: t.name ?? found?.name, logoUrl: t.logoUrl ?? found?.logoUrl }, found?.source ?? "registry", t.lastSeenAt);
  };

  // ── Build grouped display rows ──
  // Group tokens by groupId; ungrouped tokens get their own row.
  const groupMap = new Map<string, TokenRecord[]>();
  const ungrouped: TokenRecord[] = [];
  for (const t of data.items) {
    if (t.groupId) {
      const arr = groupMap.get(t.groupId) ?? [];
      arr.push(t);
      groupMap.set(t.groupId, arr);
    } else {
      ungrouped.push(t);
    }
  }

  const rows: DisplayRow[] = [];

  // Grouped rows
  for (const [gid, members] of groupMap) {
    // Sort: most recent first
    members.sort((a, b) => (b.lastSeenAt ?? "").localeCompare(a.lastSeenAt ?? ""));
    const chains = [...new Set(members.map((m) => m.chain))];
    rows.push({
      key: `g-${gid}`,
      primary: members[0]!,
      members,
      chains,
      totalIntakes: members.reduce((s, m) => s + m.intakeCount, 0),
      latestSeen: members[0]!.lastSeenAt,
      groupId: gid,
    });
  }

  // Ungrouped rows
  for (const t of ungrouped) {
    rows.push({
      key: t.id,
      primary: t,
      members: [t],
      chains: [t.chain],
      totalIntakes: t.intakeCount,
      latestSeen: t.lastSeenAt,
      groupId: null,
    });
  }

  // Sort all rows by latest seen descending
  rows.sort((a, b) => (b.latestSeen ?? "").localeCompare(a.latestSeen ?? ""));

  // ── Summary stats (unique tokens = rows count) ──
  const uniqueTokens = rows.length;
  const activeCount = rows.filter((r) => r.members.some((m) => m.status === "active")).length;
  const allChains = new Set(data.items.map((t) => t.chain));
  const totalIntakes = data.items.reduce((sum, t) => sum + t.intakeCount, 0);

  return (
    <>
      <PageHeader
        title={<T s={"Token Intelligence"} />}
        subtitle={<T s={"Manual token intake creates a persistent Token/Asset research record. A contract or mint address is never stored as a wallet."} />}
        actions={<LiveRefresh seconds={60} />}
      />
      <div className="space-y-5">
        {/* Stats Row */}
        {data.items.length > 0 ? (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Stat label={<T s={"Token"} />} value={uniqueTokens} hint={<T s={"Unique tokens"} />} />
            <Stat label={<T s={"active"} />} value={<span className="text-good">{activeCount}</span>} />
            <Stat label={<T s={"Chain"} />} value={
              <span className="inline-flex items-center gap-1">
                {[...allChains].map((c) => <ChainMark key={c} chain={c} />)}
                <span className="text-sm">{allChains.size}</span>
              </span>
            } hint={<T s={"networks"} />} />
            <Stat label={<T s={"Intakes"} />} value={totalIntakes} />
          </div>
        ) : null}

        <AddTokenForm />
        <form method="get" className="card card-pad grid gap-3 sm:grid-cols-[1.5fr_160px_160px_auto] sm:items-end" role="search">
          <div>
            <label className="label" htmlFor="t-q"><T s={"Search"} /></label>
            <input id="t-q" name="q" defaultValue={q.q} className="input" placeholder="Address, symbol or name" />
          </div>
          <div>
            <label className="label" htmlFor="t-chain"><T s={"Chain"} /></label>
            <select id="t-chain" name="chain" defaultValue={q.chain ?? ""} className="input">
              <TOption value="" s={"All"} />
              {CHAINS.map((c) => <option key={c} value={c}>{CHAIN_NAMES[c]}</option>)}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="t-status"><T s={"Status"} /></label>
            <select id="t-status" name="status" defaultValue={q.status} className="input">
              <TOption value="active" s={"active"} />
              <TOption value="archived" s={"archived"} />
              <TOption value="excluded" s={"excluded"} />
              <TOption value="all" s={"all"} />
            </select>
          </div>
          <button className="btn btn-primary" type="submit"><T s={"Apply"} /></button>
        </form>
        {rows.length === 0 ? (
          <EmptyState title={<T s={"No token research records yet"} />}><T s={"Add a token contract or Solana mint address to begin research."} /></EmptyState>
        ) : (
          <div className="overflow-x-auto rounded-2xl border border-line/60">
            <table className="w-full min-w-[42rem] text-left text-xs">
              <thead className="bg-raised/80 text-muted">
                <tr>
                  <th className="px-3 py-2.5"><T s={"Token"} /></th>
                  <th className="px-3 py-2.5"><T s={"Total supply"} /></th>
                  <th className="px-3 py-2.5"><T s={"Networks"} /></th>
                  <th className="px-3 py-2.5"><T s={"Status"} /></th>
                  <th className="px-3 py-2.5"><T s={"Intakes"} /></th>
                  <th className="px-3 py-2.5"><T s={"Last seen"} /></th>
                  <th className="px-3 py-2.5" />
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const p = row.primary;
                  const isGrouped = row.members.length > 1;
                  const anyActive = row.members.some((m) => m.status === "active");
                  return (
                    <tr key={row.key} className="group border-t border-line/40 transition-colors hover:bg-raised/30">
                      <td className="px-3 py-2.5">
                        <TokenCard chain={p.chain} address={p.address} identity={merged(p)} href={`/tokens/${p.id}`} showChain={false} />
                      </td>
                      <td className="px-3 py-2.5 tabular-nums">{supplies.has(p.address) ? formatSupply(supplies.get(p.address)!.supply) : "—"}</td>
                      <td className="px-3 py-2.5">
                        {isGrouped ? (
                          <span className="inline-flex items-center gap-1" title={row.chains.map((c) => CHAIN_NAMES[c]).join(", ")}>
                            {row.chains.map((c) => <ChainMark key={c} chain={c} size={16} />)}
                            <span className="text-muted text-[11px]">{row.chains.length}</span>
                          </span>
                        ) : (
                          <ChainTag chain={p.chain} />
                        )}
                      </td>
                      <td className="px-3 py-2.5">
                        <span className="inline-flex items-center gap-1">
                          <Badge tone={anyActive ? "good" : p.status === "excluded" ? "bad" : "neutral"}>{anyActive ? "active" : p.status}</Badge>
                          {isGrouped ? <Badge tone="accent" title={`${row.members.length} networks linked`}>🔗 {row.members.length}</Badge> : null}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 tabular-nums">{row.totalIntakes}</td>
                      <td className="px-3 py-2.5 whitespace-nowrap text-muted">{formatDateTime(row.latestSeen)}</td>
                      <td className="px-3 py-2.5">
                        <Link href={`/tokens/${p.id}`} className="text-accent opacity-0 transition-opacity group-hover:opacity-100 hover:underline">→</Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}
