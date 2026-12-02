import Link from "next/link";
import type { HealthView } from "@/lib/alerts";
import { formatDateTime, formatInt } from "@/lib/format";
import { ago, type T } from "@/lib/lang";
import { getT } from "@/lib/lang-server";
import { Badge } from "./ui";

const HOUR = 3_600_000;
const when = (t: T, at: string | null) => (at ? `${formatDateTime(at)} (${ago(t, at)})` : t("never seen"));
/** A mark older than this is not treated as working. */
const recent = (at: string | null, hours: number) => Boolean(at && Date.now() - Date.parse(at) < hours * HOUR);

function Row({ label, ok, state, detail }: { label: string; ok: boolean; state: string; detail: string }) {
  return (
    <li className="flex flex-wrap items-center gap-2">
      <Badge tone={ok ? "good" : "warn"}>{state}</Badge>
      <span className="font-medium">{label}</span>
      <span className="text-muted">{detail}</span>
    </li>
  );
}

export async function HealthCard({ health: h }: { health: HealthView }) {
  const t = await getT();
  const cronOk = recent(h.lastCron, 1);
  const hookOk = recent(h.lastWebhook, 24);
  return (
    <section className="card card-pad mb-4 space-y-2 text-sm" aria-labelledby="health-h">
      <h2 id="health-h" className="font-semibold">{t("Is it watching by itself?")}</h2>
      {!h.live ? <p className="text-xs text-warn">{t("Demo or not connected: nothing real is being watched.")}</p> : null}
      {!h.storage ? <p className="text-xs text-bad">{t("Apply migration 0030 in Supabase to record signals and these times.")}</p> : null}
      <ul className="space-y-1.5">
        <Row label={t("Scheduled checking")} ok={!h.paused && cronOk} state={h.paused ? t("paused") : cronOk ? t("working") : t("not running")}
          detail={`${h.cronReady ? "" : t("{name} is not set.", { name: "SMIA_CRON_SECRET" }) + " "}${t("Last scheduler call:")} ${when(t, h.lastCron)}`} />
        <Row label={t("Instant push (webhook)")} ok={hookOk} state={!h.webhookReady ? t("not set up") : hookOk ? t("receiving") : t("quiet")} detail={`${t("Last push:")} ${when(t, h.lastWebhook)}`} />
        <Row label={t("Last wallet check")} ok={recent(h.lastCheck, 1)} state={recent(h.lastCheck, 1) ? t("recent") : t("old")} detail={when(t, h.lastCheck)} />
        <Row label={t("Provider calls today (UTC)")} ok={h.used < h.cap * 0.9} state={t("{n} left", { n: formatInt(Math.max(0, h.cap - h.used)) })} detail={t("{used} of {cap} used", { used: formatInt(h.used), cap: formatInt(h.cap) })} />
        <Row label={t("Telegram alerts")} ok={h.alerts.enabled && h.alerts.ready} state={h.alerts.enabled && h.alerts.ready ? "ON" : "OFF"} detail="" />
      </ul>
      <p className="text-xs text-muted"><Link className="underline" href="/alerts">{t("Alerts")}</Link> · <Link className="underline" href="/activity">{t("Monitoring")}</Link> · <Link className="underline" href="/queue">{t("Jobs")}</Link></p>
    </section>
  );
}
