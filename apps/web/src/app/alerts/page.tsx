import type { Metadata } from "next";
import Link from "next/link";
import { HealthCard } from "@/components/health-card";
import { Badge, Notice, PageHeader } from "@/components/ui";
import { ALERTS_BTC_KEY, ALERTS_PERPS_KEY, alertSettings } from "@/lib/alerts";
import { getSettingValues } from "@/lib/runtime-settings";
import { formatDateTime } from "@/lib/format";
import { loadHealth } from "@/lib/health";
import { getSignalLogRepository } from "@/lib/repository";
import { getTokenNames } from "@/lib/token-names";
import { TokenLabel } from "@/components/token-label";
import { setAlertLanguageAction, setAlertsAction, setBtcAlertsAction, setPerpAlertsAction, setTrendAlertsAction, testAlertAction } from "./actions";
import { getT } from "@/lib/lang-server";

export const metadata: Metadata = { title: "Alerts" };
export const dynamic = "force-dynamic";

const SAVED: Record<string, string> = { on: "Alerts are ON.", off: "Alerts are OFF. Nothing is sent.", test: "Test message sent. Look in Telegram.", language: "Message language saved.", trendOn: "Trend alerts are ON.", trendOff: "Trend alerts are OFF.", perpsOn: "Top position alerts are ON.", perpsOff: "Top position alerts are OFF.", btcOn: "Bitcoin alerts are ON.", btcOff: "Bitcoin alerts are OFF." };

export default async function AlertsPage({ searchParams }: { searchParams?: Promise<{ saved?: string; error?: string }> }) {
  const sp = (await searchParams) ?? {};
  const t = await getT();
  const s = await alertSettings();
  const btcOn = (await getSettingValues())[ALERTS_BTC_KEY] === 1;
  const perpsOn = (await getSettingValues())[ALERTS_PERPS_KEY] === 1;
  const health = await loadHealth();
  const sent = await getSignalLogRepository().then((r) => r.list(500)).then((all) => all.filter((x) => x.notifiedAt).slice(0, 15)).catch(() => []);
  const names = await getTokenNames(sent.map((x) => x.mint));
  const on = s.enabled && s.ready;

  return (
    <>
      <PageHeader title={t("Alerts")} subtitle={t("Telegram messages when followed wallets buy, sell or move a token. Nothing is sent until you switch this on.")} />
      <div className="space-y-4">
        {sp.saved && Object.hasOwn(SAVED, sp.saved) ? <Notice tone="good" title={t("Done")}>{t(SAVED[sp.saved]!)}</Notice> : null}
        {sp.error ? <Notice tone="bad" title={t("Not done")}>{t(sp.error.slice(0, 300))}</Notice> : null}

        <section className={`card card-pad space-y-3 border-2 ${on ? "border-good" : "border-line"}`} aria-labelledby="sw-h">
          <div className="flex flex-wrap items-center gap-3">
            <h2 id="sw-h" className="text-base font-semibold">{on ? t("Alerts are ON") : t("Alerts are OFF")}</h2>
            <Badge tone={s.ready ? "good" : "warn"}>{s.ready ? t("Telegram set up") : t("Telegram not set up")}</Badge>
          </div>
          <p className="text-sm text-muted">
            {t("When ON: a message when {n}+ independent followed wallets are buying a token.", { n: s.minBuyers })}
            {" "}{s.minSellers > 0 ? t("Also when {n}+ are selling, or one sends a token to another address.", { n: s.minSellers }) : t("Sell alerts are off.")}
            {" "}<Link className="underline" href="/settings#alerts">{t("Change these numbers")}</Link>
          </p>
          <div className="flex flex-wrap gap-2">
            <form action={setAlertsAction}>
              <input type="hidden" name="on" value={s.enabled ? "0" : "1"} />
              <button type="submit" className={`btn ${s.enabled ? "" : "btn-primary"}`} disabled={!s.enabled && !s.ready}>{s.enabled ? t("Turn alerts OFF") : t("Turn alerts ON")}</button>
            </form>
            <form action={testAlertAction}>
              <button type="submit" className="btn" disabled={!s.ready}>{t("Send a test message")}</button>
            </form>
          </div>
          <p className="text-xs text-muted">{t("Messages go out only while something is checking: the webhook, scheduled monitoring, or the front page being open.")}</p>
          <form action={setTrendAlertsAction} className="flex flex-wrap items-center gap-2 border-t border-line pt-3 text-sm">
            <input type="hidden" name="on" value={s.trend ? "0" : "1"} />
            <span className="font-medium">{s.trend ? t("Also message when a token starts to move: ON") : t("Also message when a token starts to move: OFF")}</span>
            <button type="submit" className="btn">{s.trend ? t("Turn trend alerts OFF") : t("Turn trend alerts ON")}</button>
            <p className="w-full text-xs text-muted">{t("Needs alerts ON and the scheduler running (Queue page); without it nothing checks while the app is closed.")}</p>
          </form>
          <form action={setPerpAlertsAction} className="flex flex-wrap items-center gap-2 border-t border-line pt-3 text-sm">
            <input type="hidden" name="on" value={perpsOn ? "0" : "1"} />
            <span className="font-medium">{perpsOn ? t("Also message when top-trader traders change a perp position: ON") : t("Also message when top-trader traders change a perp position: OFF")}</span>
            <button type="submit" className="btn">{perpsOn ? t("Turn top position alerts OFF") : t("Turn top position alerts ON")}</button>
            <p className="w-full text-xs text-muted">{t("Needs alerts ON and the scheduler running (Queue page). See the Top position holders page.")}</p>
          </form>
          <form action={setBtcAlertsAction} className="flex flex-wrap items-center gap-2 border-t border-line pt-3 text-sm">
            <input type="hidden" name="on" value={btcOn ? "0" : "1"} />
            <span className="font-medium">{btcOn ? t("Also message when a followed Bitcoin wallet receives or sends a big amount: ON") : t("Also message when a followed Bitcoin wallet receives or sends a big amount: OFF")}</span>
            <button type="submit" className="btn">{btcOn ? t("Turn Bitcoin alerts OFF") : t("Turn Bitcoin alerts ON")}</button>
            <p className="w-full text-xs text-muted">{t("The smallest amount is set under Settings > Bitcoin tracking. Needs alerts ON and the scheduler running (Queue page).")}</p>
          </form>
          <form action={setAlertLanguageAction} className="flex flex-wrap items-center gap-2 text-sm">
            <span>{t("Telegram message language:")}</span>
            <button type="submit" name="lang" value="en" aria-pressed={s.lang === "en"} className={`btn ${s.lang === "en" ? "btn-primary" : ""}`}>English</button>
            <button type="submit" name="lang" value="ta" lang="ta" aria-pressed={s.lang === "ta"} className={`btn ${s.lang === "ta" ? "btn-primary" : ""}`}>தமிழ்</button>
          </form>
        </section>

        <HealthCard health={health} />

        <section className="card card-pad space-y-2 text-sm" aria-labelledby="how-h">
          <h2 id="how-h" className="text-base font-semibold">{t("Set up Telegram (once)")}</h2>
          <ol className="list-decimal space-y-1 pl-5">
            <li>{t("In Telegram, open @BotFather, send /newbot and follow the questions. It gives you a bot token.")}</li>
            <li>{t("Open your new bot and send it any message.")}</li>
            <li>{t("In your browser open this address and read the number after \"chat\":{\"id\": :")} <code className="break-all font-mono">https://api.telegram.org/bot&lt;your token&gt;/getUpdates</code></li>
            <li>{t("In Vercel → Settings → Environment Variables add these two, then redeploy:")} <code className="font-mono">TELEGRAM_BOT_TOKEN</code>, <code className="font-mono">TELEGRAM_CHAT_ID</code></li>
            <li>{t("Come back, send a test message, then switch alerts on.")}</li>
          </ol>
          <p className="text-xs text-muted">{t("Keep the token private: anyone who has it can use your bot. This app never shows it and has no field to type it into.")}</p>
        </section>

        <section className="space-y-2" aria-labelledby="sent-h">
          <h2 id="sent-h" className="text-base font-semibold">{t("Recently sent")}</h2>
          {sent.length === 0 ? <p className="text-sm text-muted">{t("Nothing has been sent.")}</p> : (
            <ul className="card card-pad space-y-2 text-sm">
              {sent.map((x) => (
                <li key={x.id} className="flex flex-wrap items-center gap-2">
                  <Badge tone={x.kind === "buy" ? "good" : "bad"}>{x.kind === "buy" ? t("buying") : t("selling")}</Badge>
                  <TokenLabel mint={x.mint} tokens={names} />
                  <span className="text-muted">{t("{n} wallet(s)", { n: x.independent })} · {formatDateTime(x.notifiedAt!)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </>
  );
}
