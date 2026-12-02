import Link from "next/link";
import type { HealthView } from "@/lib/alerts";
import { formatDateTime, formatInt, timeAgo } from "@/lib/format";
import { Badge } from "./ui";

const HOUR = 3_600_000;
const when = (at: string | null) => (at ? `${formatDateTime(at)} (${timeAgo(at)})` : "never seen");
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

export function HealthCard({ health: h }: { health: HealthView }) {
  const cronOk = recent(h.lastCron, 1);
  const hookOk = recent(h.lastWebhook, 24);
  return (
    <section className="card card-pad mb-4 space-y-2 text-sm" aria-labelledby="health-h">
      <h2 id="health-h" className="font-semibold">Is it watching by itself?</h2>
      {!h.live ? <p className="text-xs text-warn">Demo or not connected: nothing real is being watched.</p> : null}
      {!h.storage ? <p className="text-xs text-bad">Apply migration 0030 in Supabase to record signals and these times.</p> : null}
      <ul className="space-y-1.5">
        <Row label="Scheduled checking" ok={!h.paused && cronOk} state={h.paused ? "paused" : cronOk ? "working" : "not running"}
          detail={`${h.cronReady ? "" : "SMIA_CRON_SECRET is not set. "}Last scheduler call: ${when(h.lastCron)}`} />
        <Row label="Instant push (webhook)" ok={hookOk} state={!h.webhookReady ? "not set up" : hookOk ? "receiving" : "quiet"} detail={`Last push: ${when(h.lastWebhook)}`} />
        <Row label="Last wallet check" ok={recent(h.lastCheck, 1)} state={recent(h.lastCheck, 1) ? "recent" : "old"} detail={when(h.lastCheck)} />
        <Row label="Provider calls today (UTC)" ok={h.used < h.cap * 0.9} state={`${formatInt(Math.max(0, h.cap - h.used))} left`} detail={`${formatInt(h.used)} of ${formatInt(h.cap)} used`} />
        <Row label="Telegram alerts" ok={h.alerts.enabled && h.alerts.ready} state={h.alerts.enabled && h.alerts.ready ? "ON" : "OFF"} detail="" />
      </ul>
      <p className="text-xs text-muted"><Link className="underline" href="/alerts">Alerts</Link> · <Link className="underline" href="/activity">Monitoring</Link> · <Link className="underline" href="/queue">Jobs</Link></p>
    </section>
  );
}
