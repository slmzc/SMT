import { LiveRefresh } from "@/components/live-refresh";
import type { Metadata } from "next";
import Link from "next/link";
import { nativeSymbol } from "@smia/shared";
import type { ClusterFeedback, ClusterRun, StoredCluster } from "@smia/shared";
import { getClusterRepository } from "@/lib/repository";
import { buildClusterRows, REVIEW_BADGE } from "@/lib/cluster-view";
import { ClusterReviewForm, RebuildClustersForm } from "@/components/cluster-forms";
import { Badge, EmptyState, Notice, PageHeader } from "@/components/ui";
import { NetworkGraph } from "@/components/network-graph";
import { TokenLabel } from "@/components/token-label";
import { describeCluster } from "@/lib/cluster-picture";
import { formatDateTime } from "@/lib/format";
import { T } from "@/components/t";

export const metadata: Metadata = { title: "Cluster intelligence" };
export const dynamic = "force-dynamic";

const when = formatDateTime;

export default async function ClustersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const showDismissed = (await searchParams).show === "dismissed";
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
  // Pictures for the first dozen clusters; the rest keep the text summary (bounded database reads).
  const pictures = new Map(await Promise.all((view?.rows.slice(0, 12) ?? []).map(async (r) => [r.cluster.id, await describeCluster(r.cluster).catch(() => null)] as const)));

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
            <span>{view!.rows.length} shown</span>
            {view!.hiddenDismissed > 0 ? <Link className="underline" href="/clusters?show=dismissed">{view!.hiddenDismissed} dismissed hidden — show</Link> : null}
            {showDismissed ? <Link className="underline" href="/clusters"><T s={"hide dismissed"} /></Link> : null}
          </div>

          {view!.rows.length === 0 ? (
            <EmptyState title={<T s={"No clusters to show"} />}>{view!.hiddenDismissed > 0 ? <T s={"Every cluster of the latest run is dismissed."} /> : <T s={"Run relationship tracing, then rebuild clusters."} />}</EmptyState>
          ) : (
            view!.rows.map(({ cluster: c, review, evidenceLine }) => {
              const badge = REVIEW_BADGE[review.status];
              return (
                <div key={c.id} className="card card-pad">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-medium">{c.label ?? "Cluster"} <span className="font-mono text-xs text-muted">{c.key}</span></div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={badge.tone} title={badge.hint}>{badge.text}</Badge>
                      <Badge tone="neutral">{c.size} wallets</Badge>
                      <Badge tone="info">{c.chain}</Badge>
                    </div>
                  </div>
                  <p className="mt-1 text-xs text-muted">{evidenceLine}</p>
                  {(() => {
                    const p = pictures.get(c.id);
                    return p ? (
                      <div className="mt-3 space-y-3">
                        <div>
                          <div className="label"><T s={"Why are these grouped?"} /></div>
                          <ul className="list-disc pl-5 text-sm">{p.reasons.map((x) => <li key={x}>{x}</li>)}</ul>
                        </div>
                        {p.shared.length ? (
                          <div>
                            <div className="label"><T s={"Tokens more than one of them traded"} /></div>
                            <ul className="mt-1 flex flex-wrap gap-2">
                              {p.shared.map((t) => <li key={t.mint} className="flex items-center gap-2 rounded-lg border border-line px-2.5 py-1.5 text-sm"><TokenLabel mint={t.mint} tokens={p.tokens} compact /><span className="text-xs text-muted">{t.traders} wallets{t.winners ? `, ${t.winners} won` : ""}</span></li>)}
                            </ul>
                          </div>
                        ) : null}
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
