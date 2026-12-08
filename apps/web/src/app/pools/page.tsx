import type { Metadata } from "next";
import { PageHeader, Badge } from "@/components/ui";
import { T } from "@/components/t";
import { LiveRefresh } from "@/components/live-refresh";
import { getRuntimeConfig } from "@/lib/runtime-settings";
import { getPoolRepository } from "@/lib/repository";
import { getDemoPoolData } from "@/lib/supabase-pools";
import { PoolDashboard, type PoolDashboardProps } from "@/components/pool-dashboard";

export const metadata: Metadata = { title: "Pool Monitor" };
export const dynamic = "force-dynamic";

export default async function PoolMonitorPage() {
  const cfg = await getRuntimeConfig();
  const isDemo = cfg.mode === "demo";

  let props: PoolDashboardProps;

  if (isDemo) {
    const demo = getDemoPoolData();
    props = { ...demo, isDemo: true };
  } else {
    const repo = getPoolRepository();
    if (!repo) {
      const demo = getDemoPoolData();
      props = { ...demo, isDemo: true };
    } else {
      const [watches, discoveries, events, alerts, monitorStatus, stats] = await Promise.all([
        repo.listWatches(),
        repo.listAllDiscoveries(),
        repo.listRecentEvents(50),
        repo.listAlerts(50),
        repo.getMonitorStatus(),
        repo.getStats(),
      ]);
      props = { watches, discoveries, events, alerts, monitorStatus, stats, isDemo: false };
    }
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title={
          <span className="flex items-center gap-2">
            <span className="text-2xl">🌊</span>
            <T s={"Pool Monitor"} />
            {isDemo ? <Badge tone="bad"><T s={"synthetic"} /></Badge> : <Badge tone="good">LIVE</Badge>}
          </span>
        }
        subtitle={<T s={"Dark pool discovery, liquidity monitoring & flash crash detection across 30+ chains"} />}
        actions={<LiveRefresh seconds={60} />}
      />
      <PoolDashboard {...props} />
    </div>
  );
}
