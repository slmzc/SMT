import { LiveRefresh } from "@/components/live-refresh";
import type { Metadata } from "next";
import Link from "next/link";
import { CHAIN_NAMES, nativeSymbol, shortAddress } from "@smia/shared";
import type { ClusterFeedback, ClusterRun, StoredCluster } from "@smia/shared";
import { getClusterRepository } from "@/lib/repository";
import { buildClusterRows, clusterStrength, parseEvidence, REVIEW_BADGE } from "@/lib/cluster-view";
import { ClusterReviewForm, RebuildClustersForm } from "@/components/cluster-forms";
import { Badge, EmptyState, Notice, PageHeader, Stat } from "@/components/ui";
import { NetworkGraph } from "@/components/network-graph";
import { ClusterCoins } from "@/components/cluster-coins";
import { ChainMark } from "@/components/chain-tag";
import { TokenIcon } from "@/components/token-icon";
import { CLUSTERS_READ, clusterCoinNames, loadClusterData } from "@/lib/cluster-coins";
import { describeCluster } from "@/lib/cluster-picture";
import { formatDateTime } from "@/lib/format";
import { StrengthMeter, EvidenceBreakdown, ReviewStatus } from "@/components/cluster-stats";
import { T } from "@/components/t";
import { ClusterHeatmap, type ClusterHeatmapEntry } from "@/components/cluster-heatmap";

export const metadata: Metadata = { title: "Cluster intelligence" };
export const dynamic = "force-dynamic";

const when = formatDateTime;

export default async function ClustersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const showDismissed = sp.show === "dismissed";
  const coin = typeof sp.coin === "string" ? sp.coin : "";
  let load: { error: string } | { clusters: StoredCluster[]; runs: ClusterRun[]; feedback: ClusterFeedback[]; recent: ClusterFeedback[] };
  try {
    const repo = await getClusterRepository();
    const [clusters, runs, feedback, recent] = await Promise.all([
      repo.listClusters(),
      repo.listRuns(undefined, 10),
      repo.listFeedback(undefined, { latestPerCluster: true, limit: 2000 }),
      repo.listFeedback(undefined, { limit: 10 }),
    ]);
    load = { clusters, runs, feedback, recent };
  } catch (e) {
    console.error("clusters page failed", e instanceof Error ? e.message : "unknown");
    load = { error: "Clusters could not be loaded. If you just upgraded, apply migration 0024 and check the server configuration." };
  }

  const view = "error" in load ? null : buildClusterRows(load.clusters, load.feedback, { showDismissed });
  const latest = "error" in load ? undefined : load.runs[0];
  const data = await loadClusterData(view?.rows.map((r) => r.cluster) ?? []);
  // Coins across all shown clusters, for the filter chips: "<chain>|<address>" -> number of clusters.
  const spread = new Map<string, number>();
  for (const r of view?.rows ?? []) for (const c of data.get(r.cluster.id)?.coins ?? []) spread.set(`${r.cluster.chain}|${c.mint}`, (spread.get(`${r.cluster.chain}|${c.mint}`) ?? 0) + 1);
  const rows = (view?.rows ?? []).filter((r) => !coin || data.get(r.cluster.id)?.coins.some((c) => `${r.cluster.chain}|${c.mint}` === coin));
  const chips = [...spread].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 12);
  if (coin && spread.has(coin) && !chips.some(([k]) => k === coin)) chips.push([coin, spread.get(coin)!]);
  const names = await clusterCoinNames([...spread.keys()].map((k) => {
    const [chain, mint] = k.split("|") as [StoredCluster["chain"], string];
    return { chain, mint };
  }));
  // Pictures only where the wallet histories were read (the first dozen clusters); the rest keep the member list.
  const pictures = new Map(await Promise.all(rows.map(async (r) => {
    const d = data.get(r.cluster.id)!;
    return [r.cluster.id, d.historyRead ? await describeCluster(r.cluster, d).catch(() => null) : null] as const;
  })));
  const keep = showDismissed ? "show=dismissed&" : "";

  // Summary counts
  const totalClusters = view?.rows.length ?? 0;
  const confirmedCount = view?.rows.filter((r) => r.review.status === "confirmed").length ?? 0;
  const needsReview = view?.rows.filter((r) => r.review.status === "unreviewed" || r.review.status === "changed").length ?? 0;
  const dismissedCount = (view?.hiddenDismissed ?? 0) + (view?.rows.filter((r) => r.review.status === "dismissed").length ?? 0);

  return (
    <>
      <PageHeader
        title={<T s={"Cluster intelligence"} />}
        subtitle={<T s={"Clusters are inferred from stored relationship edges. A cluster is an investigation lead, never proof of common ownership. Your confirm/dismiss decisions are kept and are only applied to the exact same member set."} />}
        actions={<><LiveRefresh seconds={60} /><RebuildClustersForm /></>}
      />
      {"error" in load ? (
        <Notice tone="bad" title={<T s={"Could not load clusters"} />}>{load.error}</Notice>
      ) : (
        <div className="space-y-5">
          {/* ── Summary Stats ── */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Stat label={<T s={"Total Clusters"} />} value={totalClusters} />
            <Stat label={<T s={"Needs Review"} />} value={<span className={needsReview > 0 ? "text-warn" : ""}>{needsReview}</span>} />
            <Stat label={<T s={"Confirmed"} />} value={<span className="text-good">{confirmedCount}</span>} />
            <Stat label={<T s={"Dismissed"} />} value={dismissedCount} />
          </div>

          {/* ── Cluster Heatmap Overview ── */}
          {rows.length > 0 && (
            <ClusterHeatmap clusters={rows.map((r): ClusterHeatmapEntry => {
              const { score } = clusterStrength(r.cluster.size, r.cluster.evidence);
              const d = data.get(r.cluster.id);
              return {
                clusterId: r.cluster.id,
                label: `Cluster #${r.cluster.id.slice(0, 6)}`,
                memberCount: r.cluster.size,
                coinCount: d?.coins.length ?? 0,
                strength: score / 100,
                reviewStatus: r.review.status,
                chain: r.cluster.chain,
                topCoins: (d?.coins ?? []).map((c) => {
                  const id = names.get(`${r.cluster.chain}|${c.mint}`);
                  return id?.symbol ?? c.mint.slice(0, 6);
                }),
              };
            })} />
          )}

          {/* ── Latest Run Info ── */}
          {latest ? (
            <div className="card card-glass card-pad">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold"><T s={"Latest Run"} /></span>
                  <Badge tone="accent">v{latest.version}</Badge>
                  <Badge tone="neutral">{latest.algorithm}</Badge>
                </div>
                <span className="text-xs text-muted">{when(latest.createdAt)}</span>
              </div>
              {latest.version > 0 ? (
                <div className="mt-3 flex flex-wrap gap-4 text-xs">
                  <div className="flex items-center gap-1.5">
                    <span className="inline-block h-6 w-6 rounded-lg bg-accent/10 text-center text-sm font-bold leading-6 text-accent">{latest.clusterCount}</span>
                    <span className="text-muted"><T s={"clusters found"} /></span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="inline-block h-6 w-6 rounded-lg bg-info/10 text-center text-sm font-bold leading-6 text-info">{latest.walletCount}</span>
                    <span className="text-muted"><T s={"wallets analyzed"} /></span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="inline-block h-6 w-6 rounded-lg bg-good/10 text-center text-sm font-bold leading-6 text-good">{latest.edgeCount}</span>
                    <span className="text-muted"><T s={"evidence edges"} /></span>
                  </div>
                </div>
              ) : (
                <p className="mt-2 text-xs text-muted">
                  <T s={"Built before versioning: parameters were not recorded. Rebuild to create a reproducible run."} />
                </p>
              )}
            </div>
          ) : null}

          {/* ── Filter controls ── */}
          <div className="flex flex-wrap items-center gap-3 text-xs text-muted">
            <span className="font-medium">{rows.length} <T s={"shown"} /></span>
            {view!.hiddenDismissed > 0 ? <Link className="underline hover:text-accent" href="/clusters?show=dismissed">{view!.hiddenDismissed} dismissed hidden — show</Link> : null}
            {showDismissed ? <Link className="underline hover:text-accent" href="/clusters"><T s={"hide dismissed"} /></Link> : null}
          </div>

          {/* ── Coin Filter ── */}
          {chips.length ? (
            <nav aria-label="Filter clusters by coin" className="card card-pad space-y-2">
              <div className="label"><T s={"Filter by Coin"} /></div>
              <div className="flex flex-wrap gap-2">
                <Link scroll={false} aria-current={coin ? undefined : "true"} className={`btn ${coin ? "" : "btn-primary"}`} href={showDismissed ? "/clusters?show=dismissed" : "/clusters"}><T s={"Show All"} /></Link>
                {chips.map(([k, n]) => {
                  const [chain, mint] = k.split("|") as [StoredCluster["chain"], string];
                  const t = names.get(k);
                  return (
                    <Link key={k} scroll={false} aria-current={k === coin ? "true" : undefined} title={`${t?.name ?? mint} · ${CHAIN_NAMES[chain]}`} className={`btn gap-1.5 ${k === coin ? "btn-primary" : ""}`} href={`/clusters?${keep}coin=${encodeURIComponent(k)}`}>
                      <TokenIcon url={t?.logoUrl} text={t?.symbol ?? t?.name ?? "?"} size={18} />
                      {t?.symbol ?? t?.name ?? shortAddress(mint, 4, 4)}
                      <ChainMark chain={chain} />
                      <span className="text-xs opacity-70">{n}</span>
                    </Link>
                  );
                })}
              </div>
            </nav>
          ) : null}
          {rows.length > CLUSTERS_READ ? <p className="text-xs text-muted"><T s={"Wallet histories and maps are shown for the first 12 clusters."} /></p> : null}

          {/* ── Cluster Cards ── */}
          {rows.length === 0 ? (
            <EmptyState title={<T s={"No clusters to show"} />}>{coin ? <T s={"No shown cluster is connected to this coin."} /> : view!.hiddenDismissed > 0 ? <T s={"Every cluster of the latest run is dismissed."} /> : <T s={"Run relationship tracing, then rebuild clusters."} />}</EmptyState>
          ) : (
            rows.map(({ cluster: c, review, evidenceLine: _evLine }, idx) => {
              const badge = REVIEW_BADGE[review.status];
              const strength = clusterStrength(c.size, c.evidence);
              const parsedEv = parseEvidence(c.evidence);
              return (
                <div key={c.id} className="card card-pad animate-fade-in" style={{ animationDelay: `${idx * 50}ms` }}>
                  {/* ── Header ── */}
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base font-bold">{c.label ?? "Cluster"}</h3>
                        <span className="rounded bg-raised px-1.5 py-0.5 font-mono text-[10px] text-muted">{c.key}</span>
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center gap-3">
                        <Badge tone="info"><span className="inline-flex items-center gap-1"><ChainMark chain={c.chain} />{CHAIN_NAMES[c.chain]}</span></Badge>
                        <Badge tone="neutral">{c.size} <T s={"wallets"} /></Badge>
                        <StrengthMeter level={strength.level} score={strength.score} />
                      </div>
                    </div>
                    <ReviewStatus status={review.status} hint={badge.hint} />
                  </div>

                  {/* ── Evidence ── */}
                  <div className="mt-3 rounded-xl bg-raised/50 px-3 py-2.5">
                    <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-muted"><T s={"Evidence Breakdown"} /></div>
                    <EvidenceBreakdown evidence={parsedEv} />
                  </div>

                  {/* ── Connected Coins ── */}
                  <div className="mt-4">
                    <ClusterCoins chain={c.chain} size={c.size} data={data.get(c.id)!} names={names} />
                  </div>

                  {/* ── Network Graph or Members ── */}
                  {(() => {
                    const p = pictures.get(c.id);
                    return p ? (
                      <div className="mt-4 space-y-3">
                        <div className="rounded-xl bg-raised/50 px-3 py-2.5">
                          <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted"><T s={"Connection Reasons"} /></div>
                          <ul className="space-y-1 text-sm">{p.reasons.map((x) => (
                            <li key={x} className="flex items-start gap-2">
                              <span className="mt-1.5 inline-block h-1.5 w-1.5 flex-shrink-0 rounded-full bg-accent" />
                              <span>{x}</span>
                            </li>
                          ))}</ul>
                        </div>
                        <details className="group">
                          <summary className="cursor-pointer text-sm font-medium text-accent hover:underline">
                            <T s={"Relationship Map"} /> ▾
                          </summary>
                          <div className="mt-2">
                            <NetworkGraph network={p.network} info={p.info} showLegend={false} unit={nativeSymbol(c.chain)} />
                          </div>
                        </details>
                      </div>
                    ) : (
                      <div className="mt-3">
                        <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted"><T s={"Member Wallets"} /></div>
                        <div className="flex flex-wrap gap-1 text-xs">
                          {c.members.slice(0, 12).map((m) => (
                            <Link key={m} href={`/entity/${m}${c.chain === "solana" ? "" : `?chain=${c.chain}`}`} className="rounded-lg bg-raised px-2.5 py-1 font-mono text-muted transition-colors hover:bg-accent/10 hover:text-accent" title={m}>{m.slice(0, 6)}…{m.slice(-4)}</Link>
                          ))}
                          {c.members.length > 12 ? <span className="rounded-lg bg-raised px-2.5 py-1 text-muted">+{c.members.length - 12} more</span> : null}
                        </div>
                      </div>
                    );
                  })()}

                  {/* ── Previous Decision ── */}
                  {review.feedback ? (
                    <div className="mt-3 rounded-xl border border-line/40 bg-raised/30 px-3 py-2">
                      <p className="text-xs text-muted">
                        {review.status === "changed" ? `Earlier decision on a ${Math.round((review.overlap ?? 0) * 100)}% overlapping member set (${review.feedback.verdict}) — not applied. ` : "Decision: "}
                        &ldquo;{review.feedback.note}&rdquo; — {review.feedback.actor}, {when(review.feedback.createdAt)}
                      </p>
                    </div>
                  ) : null}

                  {/* ── Review Form ── */}
                  <div className="mt-3 border-t border-line/30 pt-3">
                    <ClusterReviewForm chain={c.chain} clusterKey={c.key} hasDecision={review.feedback !== null} />
                  </div>
                </div>
              );
            })
          )}

          {/* ── History & Decisions Section ── */}
          <div className="grid gap-4 lg:grid-cols-2">
            {/* Build History */}
            <section className="card card-pad">
              <h2 className="text-sm font-semibold"><T s={"Build History"} /></h2>
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="text-muted"><tr><th className="py-1.5 pr-3"><T s={"Run"} /></th><th className="pr-3"><T s={"Built"} /></th><th className="pr-3"><T s={"Clusters"} /></th><th className="pr-3"><T s={"Wallets"} /></th><th className="pr-3"><T s={"Edges"} /></th><th><T s={"Algorithm"} /></th></tr></thead>
                  <tbody>
                    {load.runs.map((r) => (
                      <tr key={r.id} className="border-t border-line/40 transition-colors hover:bg-raised/50"><td className="py-1.5 pr-3 tabular-nums font-medium">v{r.version}</td><td className="pr-3 text-muted">{when(r.createdAt)}</td><td className="pr-3 tabular-nums">{r.clusterCount}</td><td className="pr-3 tabular-nums">{r.walletCount}</td><td className="pr-3 tabular-nums">{r.edgeCount}</td><td className="text-muted">{r.algorithm}</td></tr>
                    ))}
                  </tbody>
                </table>
                {load.runs.length === 0 ? <p className="py-2 text-xs text-muted"><T s={"No run saved yet."} /></p> : null}
              </div>
              <p className="mt-2 text-xs text-muted"><T s={"The newest 20 runs per chain are kept. Decisions are never pruned."} /></p>
            </section>

            {/* Recent Decisions */}
            <section className="card card-pad">
              <h2 className="text-sm font-semibold"><T s={"Recent Decisions"} /></h2>
              {load.recent.length ? (
                <ul className="mt-3 space-y-2">
                  {load.recent.map((f) => (
                    <li key={f.id} className="rounded-xl bg-raised/50 px-3 py-2 text-xs">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-muted">{f.clusterKey}</span>
                        <Badge tone={f.verdict === "confirmed" ? "good" : "bad"}>{f.verdict}</Badge>
                        <Badge tone="neutral">{f.members.length} wallets</Badge>
                      </div>
                      <p className="mt-1 text-muted">&ldquo;{f.note}&rdquo; — {f.actor}, {when(f.createdAt)}</p>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-3 text-xs text-muted"><T s={"No decisions recorded yet."} /></p>
              )}
            </section>
          </div>
        </div>
      )}
    </>
  );
}
