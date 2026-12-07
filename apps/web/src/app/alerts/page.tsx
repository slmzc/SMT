import type { Metadata } from "next";
import Link from "next/link";
import { HealthCard } from "@/components/health-card";
import { Badge, PageHeader } from "@/components/ui";
import { ALERTS_BTC_KEY, ALERTS_PERPS_KEY, alertSettings } from "@/lib/alerts";
import { getSettingValues } from "@/lib/runtime-settings";
import { formatDateTime } from "@/lib/format";
import { loadHealth } from "@/lib/health";
import { getSignalLogRepository } from "@/lib/repository";
import { getTokenNames } from "@/lib/token-names";
import { TokenLabel } from "@/components/token-label";
import { AlertSwitches } from "@/components/alert-switches";
import { setAlertLanguageAction, setAlertsAction, setBtcAlertsAction, setPerpAlertsAction, setTrendAlertsAction, testAlertAction } from "./actions";
import { getT } from "@/lib/lang-server";
import { AiAlertSummarySection } from "@/components/ai-alert-summary-section";
import { isAiEnabled } from "@/lib/ai-service";

export const metadata: Metadata = { title: "Alerts" };
export const dynamic = "force-dynamic";

export default async function AlertsPage() {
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
          <AlertSwitches
            enabled={s.enabled}
            ready={s.ready}
            trend={s.trend}
            perpsOn={perpsOn}
            btcOn={btcOn}
            lang={s.lang}
            setAlertsAction={setAlertsAction}
            testAlertAction={testAlertAction}
            setTrendAlertsAction={setTrendAlertsAction}
            setPerpAlertsAction={setPerpAlertsAction}
            setBtcAlertsAction={setBtcAlertsAction}
            setAlertLanguageAction={setAlertLanguageAction}
          />
        </section>

        <AiAlertSummarySection aiEnabled={isAiEnabled()} sentCount={sent.length} healthIssues={health.live ? [] : ["System not in live mode"]} />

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
