import type { Metadata } from "next";
import Link from "next/link";
import { getRepository } from "@/lib/repository";
import { getRuntimeConfig } from "@/lib/runtime-settings";
import { providerHealthReport, todayUtc } from "@/lib/provider-registry";
import { ProviderHealthPanel } from "@/components/provider-health-panel";
import { Badge, Notice, PageHeader } from "@/components/ui";
import { T } from "@/components/t";

export const metadata: Metadata = { title: "Providers & usage" };
export const dynamic = "force-dynamic";

/** SMR-M1: provider health, request accounting and daily budget. Read-only; secrets are never rendered. */
export default async function ProvidersPage() {
  const cfg = await getRuntimeConfig();
  let usedToday: number | null = null;
  if (cfg.mode === "live") {
    try {
      usedToday = await (await getRepository()).getProviderUsage("helius", todayUtc());
    } catch {
      usedToday = null;
    }
  }
  const report = providerHealthReport(cfg, usedToday);
  return (
    <>
      <PageHeader
        title={<T s={"Providers & usage"} />}
        subtitle={<T s={"Which data providers are wired, whether they are answering, and how much of the daily budget is used."} />}
        actions={<><Link href="/radar/settings" className="btn"><T s={"Radar settings →"} /></Link>{cfg.mode !== "live" ? <Badge tone="warn"><T s={"Demo: no external calls"} /></Badge> : null}</>}
      />
      <div className="mb-4">
        <Notice tone="info" title={<T s={"Provider failures never stop the app"} />}>
          A failing provider is recorded here and the affected feature reports the error; the rest of the app keeps working. Provider choice, cache, timeout and request limits are server environment settings (see <code>.env.example</code>).
        </Notice>
      </div>
      <ProviderHealthPanel report={report} />
    </>
  );
}
