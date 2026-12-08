import type { Metadata } from "next";
import Link from "next/link";
import { CAPTURE_PRESETS } from "@smia/shared";
import { ActionForm } from "@/components/action-form";
import { T } from "@/components/t";
import { Badge, PageHeader, Stat } from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import { getT } from "@/lib/lang-server";
import { getAiCaptureRepository } from "@/lib/repository";
import { addPresetAction, createSourceAction, deleteSourceAction, runCaptureAction, toggleSourceAction, updateCaptureStatusAction } from "./actions";
import { AiBadge } from "@/components/ai-insight-panel";

export const metadata: Metadata = { title: "AI Auto-Capture" };
export const dynamic = "force-dynamic";

export default async function CapturePage() {
  const t = await getT();
  const repo = getAiCaptureRepository();
  const [sources, captures, stats] = await Promise.all([
    repo.listSources(),
    repo.listCaptures({ limit: 50 }),
    repo.getStats(),
  ]);

  const sourceTypeIcons: Record<string, string> = {
    on_chain: "⛓", market: "📊", social: "💬", news: "📰", custom: "🔧",
  };

  return (
    <div className="space-y-5">
      <PageHeader title={t("AI Auto-Capture")} subtitle={<><AiBadge /> <span className="text-sm text-muted"><T s={"Automatically fetch, analyze, and store on-chain and internet data."} /></span></>} />

      {/* Stats */}
      <section className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <Stat label={<T s={"Total Sources"} />} value={stats.totalSources} />
        <Stat label={<T s={"Active Sources"} />} value={stats.activeSources} />
        <Stat label={<T s={"Total Captures"} />} value={stats.totalCaptures} />
        <Stat label={<T s={"Pending Review"} />} value={stats.pendingCaptures} />
        <Stat label={<T s={"Starred"} />} value={stats.starredCaptures} />
        <Stat label={<T s={"Last 24h"} />} value={stats.capturesLast24h} />
      </section>

      {/* Quick presets */}
      <section className="card card-pad space-y-3" aria-labelledby="presets-h">
        <h2 id="presets-h" className="text-sm font-semibold"><T s={"Quick Setup Presets"} /></h2>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {Object.entries(CAPTURE_PRESETS).map(([key, preset]) => (
            <ActionForm key={key} action={addPresetAction}>
              <input type="hidden" name="preset" value={key} />
              <button type="submit" className="card card-pad flex flex-col gap-1 text-left transition-colors hover:border-accent/50 w-full">
                <span className="text-sm font-medium">{sourceTypeIcons[preset.sourceType]} {t(preset.name)}</span>
                <span className="text-xs text-muted">{t(preset.sourceType)} · {preset.cron}</span>
              </button>
            </ActionForm>
          ))}
        </div>
      </section>

      {/* Add custom source */}
      <section className="card card-pad space-y-3" aria-labelledby="add-h">
        <h2 id="add-h" className="text-sm font-semibold"><T s={"Add Custom Source"} /></h2>
        <ActionForm action={createSourceAction}>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <input name="name" placeholder={t("Source name")} required className="input" />
            <select name="sourceType" className="input" defaultValue="on_chain">
              <option value="on_chain">{t("On-chain")}</option>
              <option value="market">{t("Market")}</option>
              <option value="social">{t("Social")}</option>
              <option value="news">{t("News")}</option>
              <option value="custom">{t("Custom")}</option>
            </select>
            <input name="cron" placeholder={t("Schedule (cron)")} className="input" />
            <button type="submit" className="btn btn-primary"><T s={"Add Source"} /></button>
          </div>
          <input type="hidden" name="config" value="{}" />
        </ActionForm>
      </section>

      {/* Sources list */}
      <section className="card card-pad space-y-3" aria-labelledby="sources-h">
        <h2 id="sources-h" className="font-semibold"><T s={"Capture Sources"} /> <Badge tone="accent">{sources.length}</Badge></h2>
        {sources.length === 0 ? (
          <p className="text-sm text-muted"><T s={"No capture sources configured. Add a preset or create a custom source above."} /></p>
        ) : (
          <div className="divide-y divide-line/40">
            {sources.map((src) => (
              <div key={src.id} className="flex flex-wrap items-center gap-3 py-3">
                <span className="text-lg">{sourceTypeIcons[src.sourceType] ?? "📡"}</span>
                <div className="min-w-0 flex-1 basis-40">
                  <p className="text-sm font-medium">{src.name}</p>
                  <p className="text-xs text-muted">
                    {t(src.sourceType)} {src.scheduleCron ? `· ${src.scheduleCron}` : ""} {src.lastRunAt ? `· ${t("Last run")}: ${formatDateTime(src.lastRunAt)}` : ""}
                  </p>
                </div>
                <Badge tone={src.enabled ? "good" : "neutral"}>{src.enabled ? t("Active") : t("Inactive")}</Badge>
                <div className="flex gap-1">
                  <ActionForm action={runCaptureAction}>
                    <input type="hidden" name="sourceId" value={src.id} />
                    <button type="submit" className="btn btn-sm" title={t("Run now")}>▶</button>
                  </ActionForm>
                  <ActionForm action={toggleSourceAction}>
                    <input type="hidden" name="id" value={src.id} />
                    <input type="hidden" name="enable" value={src.enabled ? "false" : "true"} />
                    <button type="submit" className="btn btn-sm">{src.enabled ? "⏸" : "⏵"}</button>
                  </ActionForm>
                  <ActionForm action={deleteSourceAction}>
                    <input type="hidden" name="id" value={src.id} />
                    <button type="submit" className="btn btn-sm text-bad">✕</button>
                  </ActionForm>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Recent captures */}
      <section className="card card-pad space-y-3" aria-labelledby="cap-h">
        <h2 id="cap-h" className="font-semibold"><T s={"Recent Captures"} /> <Badge tone="neutral">{captures.length}</Badge></h2>
        {captures.length === 0 ? (
          <p className="text-sm text-muted"><T s={"No captures yet. Add a source and click Run to start capturing data."} /></p>
        ) : (
          <div className="space-y-2">
            {captures.map((cap) => {
              const src = sources.find((s) => s.id === cap.sourceId);
              return (
                <div key={cap.id} className="rounded-lg border border-line/40 p-3 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={cap.status === "starred" ? "accent" : cap.status === "analyzed" ? "good" : cap.status === "dismissed" ? "neutral" : "warn"}>
                      {t(cap.status)}
                    </Badge>
                    {src ? <span className="text-xs text-muted">{sourceTypeIcons[src.sourceType]} {src.name}</span> : null}
                    <span className="text-xs text-muted">{formatDateTime(cap.capturedAt)}</span>
                    {cap.aiScore !== null ? (
                      <span className={`text-xs font-medium ${cap.aiScore >= 0.7 ? "text-good" : cap.aiScore >= 0.4 ? "text-warning" : "text-muted"}`}>
                        {t("Score")}: {(cap.aiScore * 100).toFixed(0)}%
                      </span>
                    ) : null}
                    <div className="ml-auto flex gap-1">
                      {cap.status !== "starred" ? (
                        <ActionForm action={updateCaptureStatusAction}>
                          <input type="hidden" name="id" value={cap.id} />
                          <input type="hidden" name="status" value="starred" />
                          <button type="submit" className="btn btn-sm" title={t("Star")}>⭐</button>
                        </ActionForm>
                      ) : null}
                      {cap.status !== "dismissed" ? (
                        <ActionForm action={updateCaptureStatusAction}>
                          <input type="hidden" name="id" value={cap.id} />
                          <input type="hidden" name="status" value="dismissed" />
                          <button type="submit" className="btn btn-sm" title={t("Dismiss")}>✕</button>
                        </ActionForm>
                      ) : null}
                    </div>
                  </div>
                  {cap.aiSummary ? <p className="text-sm text-fg/80 leading-relaxed">{cap.aiSummary}</p> : null}
                  {cap.aiTags.length > 0 ? (
                    <div className="flex flex-wrap gap-1">
                      {cap.aiTags.map((tag) => <span key={tag} className="rounded-full bg-purple-500/10 px-2 py-0.5 text-[10px] text-purple-400">{tag}</span>)}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </section>

      <p className="text-xs text-muted">
        <T s={"AI Auto-Capture is in demo mode. In production, sources fetch real on-chain and market data for AI analysis."} />
      </p>
    </div>
  );
}
