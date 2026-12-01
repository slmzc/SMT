import type { Metadata } from "next";
import { getClusterRepository } from "@/lib/repository";
import { rebuildClustersAction } from "./actions";
import { Badge, EmptyState, PageHeader } from "@/components/ui";

export const metadata: Metadata = { title: "Cluster intelligence" };
export const dynamic = "force-dynamic";

export default async function ClustersPage() {
  const clusters = await (await getClusterRepository()).listClusters();
  return (
    <>
      <PageHeader
        title="Cluster intelligence"
        subtitle="Clusters are inferred from stored relationship edges. A cluster is an investigation lead, never proof of common ownership."
        actions={
          <form action={rebuildClustersAction}>
            <button type="submit" className="btn btn-primary">Rebuild clusters</button>
          </form>
        }
      />
      <div className="space-y-3">
        {clusters.length === 0 ? (
          <EmptyState title="No clusters yet">Run relationship tracing, then rebuild clusters.</EmptyState>
        ) : (
          clusters.map((c) => (
            <div key={c.id} className="card card-pad">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-medium">{c.label ?? "Cluster"}</div>
                <div className="flex items-center gap-2">
                  <Badge tone="neutral">{c.size} wallets</Badge>
                  <Badge tone="info">{c.chain}</Badge>
                </div>
              </div>
              <div className="mt-2 flex flex-wrap gap-1 text-xs">
                {c.members.slice(0, 12).map((m) => <span key={m} className="rounded bg-raised px-2 py-1 font-mono">{m.slice(0, 8)}…</span>)}
                {c.members.length > 12 ? <span className="text-muted">+{c.members.length - 12} more</span> : null}
              </div>
            </div>
          ))
        )}
      </div>
    </>
  );
}
