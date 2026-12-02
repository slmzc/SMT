import type { Metadata } from "next";
import Link from "next/link";
import { HealthCard } from "@/components/health-card";
import { Badge, Notice, PageHeader } from "@/components/ui";
import { alertSettings } from "@/lib/alerts";
import { formatDateTime } from "@/lib/format";
import { loadHealth } from "@/lib/health";
import { getSignalLogRepository } from "@/lib/repository";
import { getTokenNames } from "@/lib/token-names";
import { TokenLabel } from "@/components/token-label";
import { setAlertsAction, testAlertAction } from "./actions";

export const metadata: Metadata = { title: "Alerts" };
export const dynamic = "force-dynamic";

const SAVED: Record<string, string> = { on: "Alerts are ON.", off: "Alerts are OFF. Nothing is sent.", test: "Test message sent. Look in Telegram." };

export default async function AlertsPage({ searchParams }: { searchParams?: Promise<{ saved?: string; error?: string }> }) {
  const sp = (await searchParams) ?? {};
  const s = await alertSettings();
  const health = await loadHealth();
  const sent = await getSignalLogRepository().then((r) => r.list(500)).then((all) => all.filter((x) => x.notifiedAt).slice(0, 15)).catch(() => []);
  const names = await getTokenNames(sent.map((x) => x.mint));
  const on = s.enabled && s.ready;

  return (
    <>
      <PageHeader title="Alerts" subtitle="Telegram messages when followed wallets buy, sell or move a token. Nothing is sent until you switch this on." />
      <div className="space-y-4">
        {sp.saved && Object.hasOwn(SAVED, sp.saved) ? <Notice tone="good" title="Done">{SAVED[sp.saved]}</Notice> : null}
        {sp.error ? <Notice tone="bad" title="Not done">{sp.error.slice(0, 300)}</Notice> : null}

        <section className={`card card-pad space-y-3 border-2 ${on ? "border-good" : "border-line"}`} aria-labelledby="sw-h">
          <div className="flex flex-wrap items-center gap-3">
            <h2 id="sw-h" className="text-base font-semibold">Alerts are {on ? "ON" : "OFF"}</h2>
            <Badge tone={s.ready ? "good" : "warn"}>{s.ready ? "Telegram set up" : "Telegram not set up"}</Badge>
          </div>
          <p className="text-sm text-muted">
            When ON: a message when {s.minBuyers}+ independent followed wallets are buying a token{s.minSellers > 0 ? `, and when ${s.minSellers}+ are selling or one sends a token to another address` : " (sell alerts are off)"}.
            {" "}<Link className="underline" href="/settings#alerts">Change these numbers</Link>
          </p>
          <div className="flex flex-wrap gap-2">
            <form action={setAlertsAction}>
              <input type="hidden" name="on" value={s.enabled ? "0" : "1"} />
              <button type="submit" className={`btn ${s.enabled ? "" : "btn-primary"}`} disabled={!s.enabled && !s.ready}>{s.enabled ? "Turn alerts OFF" : "Turn alerts ON"}</button>
            </form>
            <form action={testAlertAction}>
              <button type="submit" className="btn" disabled={!s.ready}>Send a test message</button>
            </form>
          </div>
          <p className="text-xs text-muted">Messages go out only while something is checking: the webhook, scheduled monitoring, or the front page being open.</p>
        </section>

        <HealthCard health={health} />

        <section className="card card-pad space-y-2 text-sm" aria-labelledby="how-h">
          <h2 id="how-h" className="text-base font-semibold">Set up Telegram (once)</h2>
          <ol className="list-decimal space-y-1 pl-5">
            <li>In Telegram, open <b>@BotFather</b>, send <code className="font-mono">/newbot</code> and follow the questions. It gives you a bot token.</li>
            <li>Open your new bot and send it any message.</li>
            <li>In your browser open <code className="break-all font-mono">https://api.telegram.org/bot&lt;your token&gt;/getUpdates</code> and read the number after <code className="font-mono">&quot;chat&quot;:{"{"}&quot;id&quot;:</code>.</li>
            <li>In Vercel → Settings → Environment Variables add <code className="font-mono">TELEGRAM_BOT_TOKEN</code> and <code className="font-mono">TELEGRAM_CHAT_ID</code>, then redeploy.</li>
            <li>Come back, send a test message, then switch alerts on.</li>
          </ol>
          <p className="text-xs text-muted">Keep the token private: anyone who has it can use your bot. This app never shows it and has no field to type it into.</p>
        </section>

        <section className="space-y-2" aria-labelledby="sent-h">
          <h2 id="sent-h" className="text-base font-semibold">Recently sent</h2>
          {sent.length === 0 ? <p className="text-sm text-muted">Nothing has been sent.</p> : (
            <ul className="card card-pad space-y-2 text-sm">
              {sent.map((x) => (
                <li key={x.id} className="flex flex-wrap items-center gap-2">
                  <Badge tone={x.kind === "buy" ? "good" : "bad"}>{x.kind === "buy" ? "buying" : "selling"}</Badge>
                  <TokenLabel mint={x.mint} tokens={names} />
                  <span className="text-muted">{x.independent} wallet(s) · {formatDateTime(x.notifiedAt!)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </>
  );
}
