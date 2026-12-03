import { LiveRefresh } from "@/components/live-refresh";
import type { Metadata } from "next";
import Link from "next/link";
import { CHAIN_NAMES, nativeSymbol, shortAddress } from "@smia/shared";
import type { ClusterFeedback, ClusterRun, StoredCluster } from "@smia/shared";
import { getClusterRepository } from "@/lib/repository";
import { buildClusterRows, REVIEW_BADGE } from "@/lib/cluster-view";
import { ClusterReviewForm, RebuildClustersForm } from "@/components/cluster-forms";
import { Badge, EmptyState, Notice, PageHeader } from "@/components/ui";
import { NetworkGraph } from "@/components/network-graph";
import { ClusterCoins } from "@/components/cluster-coins";
import { ChainMark } from "@/components/chain-tag";
import { TokenIcon } from "@/components/token-icon";
import { CLUSTERS_READ, clusterCoinNames, loadClusterData } from "@/lib/cluster-coins";
import { describeCluster } from "@/lib/cluster-picture";
import { formatDateTime } from "@/lib/format";
import { T } from "@/components/t";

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
        <div className="space-y-4">
          {latest ? (
            <div className="card card-pad text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone="info">Run {latest.version}</Badge>
                <Badge tone="neutral">{latest.algorithm}</Badge>
                <span className="text-muted">{when(latest.createdAt)}</span>
              </div>
              <p className="mt-2 text-xs text-muted">
                {latest.version === 0
                  ? <T s={"Built before versioning: parameters were not recorded. Rebuild to create a reproducible run."} />
                  : `Built from ${latest.walletCount} wallet(s) and ${latest.edgeCount} evidence-filtered edge(s). Parameters: ${JSON.stringify(latest.params)}. The same stored edges and parameters always give the same clusters and keys.`}
              </p>
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-3 text-xs text-muted">
            <span>{rows.length} shown</span>
            {view!.hiddenDismissed > 0 ? <Link className="underline" href="/clusters?show=dismissed">{view!.hiddenDismissed} dismissed hidden — show</Link> : null}
            {showDismissed ? <Link className="underline" href="/clusters"><T s={"hide dismissed"} /></Link> : null}
          </div>

          {chips.length ? (
            <nav aria-label="Filter clusters by coin" className="card card-pad space-y-2">
              <div className="label"><T s={"Coins across these clusters: tap one to see only its clusters"} /></div>
              <div className="flex flex-wrap gap-2">
                <Link scroll={false} aria-current={coin ? undefined : "true"} className={`btn ${coin ? "" : "btn-primary"}`} href={showDismissed ? "/clusters?show=dismissed" : "/clusters"}><T s={"All"} /></Link>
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

          {rows.length === 0 ? (
            <EmptyState title={<T s={"No clusters to show"} />}>{coin ? <T s={"No shown cluster is connected to this coin."} /> : view!.hiddenDismissed > 0 ? <T s={"Every cluster of the latest run is dismissed."} /> : <T s={"Run relationship tracing, then rebuild clusters."} />}</EmptyState>
          ) : (
            rows.map(({ cluster: c, review, evidenceLine }) => {
              const badge = REVIEW_BADGE[review.status];
              return (
                <div key={c.id} className="card card-pad">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-medium">{c.label ?? "Cluster"} <span className="font-mono text-xs text-muted">{c.key}</span></div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={badge.tone} title={badge.hint}>{badge.text}</Badge>
                      <Badge tone="neutral">{c.size} wallets</Badge>
                      <Badge tone="info"><span className="inline-flex items-center gap-1"><ChainMark chain={c.chain} />{CHAIN_NAMES[c.chain]}</span></Badge>
                    </div>
                  </div>
                  <p className="mt-1 text-xs text-muted">{evidenceLine}</p>
                  <div className="mt-3"><ClusterCoins chain={c.chain} size={c.size} data={data.get(c.id)!} names={names} /></div>
                  {(() => {
                    const p = pictures.get(c.id);
                    return p ? (
                      <div className="mt-3 space-y-3">
                        <div>
                          <div className="label"><T s={"Why are these grouped?"} /></div>
                          <ul className="list-disc pl-5 text-sm">{p.reasons.map((x) => <li key={x}>{x}</li>)}</ul>
                        </div>
                        <NetworkGraph network={p.network} info={p.info} showLegend={false} unit={nativeSymbol(c.chain)} />
                      </div>
                    ) : (
                      <div className="mt-2 flex flex-wrap gap-1 text-xs">
                    {c.members.slice(0, 12).map((m) => <span key={m} className="rounded bg-raised px-2 py-1 font-mono" title={m}>{m.slice(0, 8)}…</span>)}
                    {c.members.length > 12 ? <span className="text-muted">+{c.members.length - 12} more</span> : null}
                  </div>
                    );
                  })()}
                  {review.feedback ? (
                    <p className="mt-2 text-xs text-muted">
                      {review.status === "changed" ? `Earlier decision on a ${Math.round((review.overlap ?? 0) * 100)}% overlapping member set (${review.feedback.verdict}) — not applied. ` : "Decision: "}
                      “{review.feedback.note}” — {review.feedback.actor}, {when(review.feedback.createdAt)}
                    </p>
                  ) : null}
                  <div className="mt-2"><ClusterReviewForm chain={c.chain} clusterKey={c.key} hasDecision={review.feedback !== null} /></div>
                </div>
              );
            })
          )}

          <section className="card card-pad">
            <h2 className="text-sm font-medium"><T s={"Version history"} /></h2>
            <div className="mt-2 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="text-muted"><tr><th className="py-1 pr-3"><T s={"Run"} /></th><th className="pr-3"><T s={"Built"} /></th><th className="pr-3"><T s={"Clusters"} /></th><th className="pr-3"><T s={"Wallets"} /></th><th className="pr-3"><T s={"Edges"} /></th><th><T s={"Algorithm"} /></th></tr></thead>
                <tbody>
                  {load.runs.map((r) => (
                    <tr key={r.id} className="border-t border-line"><td className="py-1 pr-3 tabular-nums">{r.version}</td><td className="pr-3">{when(r.createdAt)}</td><td className="pr-3 tabular-nums">{r.clusterCount}</td><td className="pr-3 tabular-nums">{r.walletCount}</td><td className="pr-3 tabular-nums">{r.edgeCount}</td><td>{r.algorithm}</td></tr>
                  ))}
                </tbody>
              </table>
              {load.runs.length === 0 ? <p className="py-2 text-xs text-muted"><T s={"No run saved yet."} /></p> : null}
            </div>
            <p className="mt-2 text-xs text-muted"><T s={"The newest 20 runs per chain are kept. Decisions are never pruned."} /></p>
          </section>

          {load.recent.length ? (
            <section className="card card-pad">
              <h2 className="text-sm font-medium"><T s={"Recent decisions"} /></h2>
              <ul className="mt-2 space-y-1 text-xs text-muted">
                {load.recent.map((f) => (
                  <li key={f.id}><span className="font-mono">{f.clusterKey}</span> · {f.verdict} · {f.members.length} wallets · “{f.note}” — {f.actor}, {when(f.createdAt)}</li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      )}
    </>
  );
}
