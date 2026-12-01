import type { Metadata } from "next";
import { getReverseCampaignRepository } from "@/lib/repository";
import { createCampaignAction, runCampaignAction } from "./actions";
import { Badge, EmptyState, PageHeader } from "@/components/ui";

export const metadata: Metadata = { title: "Reverse discovery" };
export const dynamic = "force-dynamic";

export default async function CampaignsPage() {
  const campaigns = await (await getReverseCampaignRepository()).listCampaigns(20);
  return (
    <>
      <PageHeader
        title="Reverse discovery"
        subtitle="Create an auditable campaign from historical winners, then run stored internal discovery sources. A campaign never proves insider status."
      />
      <div className="space-y-4">
        <form action={createCampaignAction} className="card card-pad grid gap-3 sm:grid-cols-[1fr_120px_auto] sm:items-end">
          <div>
            <label className="label" htmlFor="campaign-name">Campaign name</label>
            <input id="campaign-name" name="name" required minLength={3} maxLength={80} className="input" placeholder="Historical winners" />
          </div>
          <div>
            <label className="label" htmlFor="campaign-limit">Seed wallets</label>
            <input id="campaign-limit" name="limit" type="number" min={1} max={50} defaultValue={10} className="input" />
          </div>
          <button type="submit" className="btn btn-primary">Create campaign</button>
        </form>
        {campaigns.length === 0 ? (
          <EmptyState title="No campaigns yet">Create a campaign from top-scored active wallets.</EmptyState>
        ) : (
          <div className="space-y-2">
            {campaigns.map((c) => (
              <div key={c.id} className="card card-pad flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="font-medium">{c.name}</div>
                  <div className="text-xs text-muted">{c.seedCount} seeds • {c.status} • {c.createdAt.slice(0, 16).replace("T", " ")}</div>
                </div>
                <div className="flex items-center gap-2">
                  <Badge tone={c.status === "completed" ? "good" : c.status === "failed" ? "bad" : "neutral"}>{c.status}</Badge>
                  <form action={runCampaignAction}>
                    <input type="hidden" name="id" value={c.id} />
                    <button type="submit" className="btn" disabled={c.status === "running"}>Run campaign</button>
                  </form>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
