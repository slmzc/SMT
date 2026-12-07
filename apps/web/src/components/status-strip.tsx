import Link from "next/link";
import type { HealthView } from "@/lib/alerts";
import { formatInt } from "@/lib/format";
import { getT } from "@/lib/lang-server";

const HOUR = 3_600_000;
const recent = (at: string | null, hours: number) => Boolean(at && Date.now() - Date.parse(at) < hours * HOUR);

function Indicator({ ok, label, href }: { ok: boolean; label: string; href?: string }) {
  const inner = (
    <span className="flex items-center gap-1.5">
      <span className={`status-dot ${ok ? "status-dot-on" : "status-dot-warn"}`} />
      <span className={ok ? "text-fg/80" : "text-warn"}>{label}</span>
    </span>
  );
  if (href) return <Link href={href} className="transition-colors hover:text-accent">{inner}</Link>;
  return inner;
}

export async function StatusStrip({ health: h }: { health: HealthView }) {
  const t = await getT();
  const cronOk = !h.paused && recent(h.lastCron, 1);
  const hookOk = recent(h.lastWebhook, 24);
  const checkOk = recent(h.lastCheck, 1);
  const capOk = h.used < h.cap * 0.9;
  const allGood = cronOk && checkOk && capOk;

  return (
    <div className="status-strip mb-5 animate-fade-in">
      <span className="flex items-center gap-1.5 font-semibold text-fg/90">
        <span className={`status-dot ${allGood ? "status-dot-on" : "status-dot-warn"}`} />
        {allGood ? t("All systems operational") : t("Needs attention")}
      </span>
      <span className="hidden sm:inline text-line/60">│</span>
      <Indicator ok={cronOk} label={t("Scheduler")} href="/activity" />
      <Indicator ok={hookOk} label={t("Webhook")} href="/webhooks" />
      <Indicator ok={checkOk} label={t("Checker")} />
      <Indicator ok={capOk} label={`${t("API")} ${formatInt(Math.max(0, h.cap - h.used))}/${formatInt(h.cap)}`} />
      <Indicator ok={h.alerts.enabled && h.alerts.ready} label={t("Alerts")} href="/alerts" />
      {!h.live && <span className="rounded-md bg-warn/10 px-1.5 py-0.5 text-warn">{t("Demo")}</span>}
    </div>
  );
}
