import Link from "next/link";
import { FRESH_MINUTES, PROOF_TEXT, RADAR_WINDOWS, type RadarLevel, type RadarWindow } from "@smia/shared";
import { followWinnersAction } from "@/app/radar-actions";
import type { loadBuyRadar, loadRadarExtras } from "@/lib/buy-radar";
import { formatAmount, formatDateTime } from "@/lib/format";
import { ago, warningText } from "@/lib/lang";
import { getT } from "@/lib/lang-server";
import { CopyButton } from "./copy-button";
import { RadarLive } from "./radar-live";
import { BuySteps } from "./viz/buy-steps";
import { TokenLabel } from "./token-label";
import { Badge } from "./ui";

const LEVEL: Record<RadarLevel, { text: string; tone: "good" | "info" | "neutral"; border: string }> = {
  crowd: { text: "several buying", tone: "good", border: "border-good" },
  pair: { text: "two buying", tone: "info", border: "border-accent" },
  single: { text: "one buying", tone: "neutral", border: "border-line" },
};

const money = (n: number) => `$${new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(n)}`;

export async function BuyRadarPanel({ data, window, extras, hideBots }: { data: Awaited<ReturnType<typeof loadBuyRadar>>; window: RadarWindow; extras: Awaited<ReturnType<typeof loadRadarExtras>> | null; hideBots: boolean }) {
  const t = await getT();
  const most = Math.max(1, ...data.tokens.map((t) => t.holders));
  return (
    <section className="card card-pad mb-4 space-y-3" aria-labelledby="radar-h">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 id="radar-h" className="font-semibold">{t("What your followed wallets are buying now")}</h2>
          <p className="text-xs text-muted">
            {t("{n} wallet(s) followed", { n: data.followed.length })} · {t("{n} main wallet(s) watched", { n: data.mains })} · {t("last check")} {data.lastCheck ? `${formatDateTime(data.lastCheck)} (${ago(t, data.lastCheck)})` : t("never")} · {t("redraws by itself")}
          </p>
        </div>
        <nav aria-label={t("Time window")} className="flex flex-wrap gap-1">
          {(Object.keys(RADAR_WINDOWS) as RadarWindow[]).map((w) => (
            <Link key={w} href={`/?w=${w}${hideBots ? "&bots=hide" : ""}`} scroll={false} aria-current={w === window ? "true" : undefined} className={`btn ${w === window ? "btn-primary" : ""}`}>{w}</Link>
          ))}
          <Link href={`/?w=${window}${hideBots ? "" : "&bots=hide"}`} scroll={false} aria-pressed={hideBots} className={`btn ${hideBots ? "btn-primary" : ""}`} title={t("Wallets that usually sell within a minute of buying")}>{t("Hide bots")}{data.bots.size ? ` (${data.bots.size})` : ""}</Link>
        </nav>
      </div>

      {data.synthetic ? <p className="text-xs font-medium text-bad">{t("Demo: these buys are invented.")}</p> : null}
      <RadarLive canCheck={data.live} />
      {data.live && data.paused ? (
        <p className="text-sm text-warn">{t("Scheduled checking is paused, so nothing is checked while this page is closed.")} <Link className="underline" href="/activity">{t("Start monitoring")}</Link></p>
      ) : null}
      {data.unfollowedWinners > 0 ? (
        <form action={followWinnersAction} className="flex flex-wrap items-center gap-2 text-sm">
          <button type="submit" className="btn btn-primary">{t("Follow wallets with 2+ wins")}</button>
          <span className="text-muted">{t("{n} not followed yet.", { n: data.unfollowedWinners })} {data.oneWinOnly > 0 ? t("{n} with only one win are left out: that can be luck.", { n: data.oneWinOnly }) : ""}</span>
        </form>
      ) : null}

      {data.tokens.length === 0 ? (
        <p className="text-sm text-muted">
          {t("No buys by followed wallets in the last {window}.", { window })} {data.followed.length === 0 ? t("Follow some wallets first: import them on the Wallet Database page, or follow your winning wallets.") : t("Trades are only seen from the moment a wallet is first checked.")}
        </p>
      ) : (
        <ul className="grid gap-3 lg:grid-cols-2">
          {data.tokens.map((k) => (
            <li key={k.mint} className={`rounded-lg border-2 p-3 ${LEVEL[k.level].border}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <TokenLabel mint={k.mint} tokens={data.names} />
                <span className="flex gap-1">
                  <Badge tone={LEVEL[k.level].tone}>{t(LEVEL[k.level].text)}</Badge>
                  {k.fresh > 0 ? <Badge tone="warn">{t("{n} new in {m}m", { n: k.fresh, m: FRESH_MINUTES })}</Badge> : null}
                </span>
              </div>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-raised" aria-hidden><div className="h-full bg-good" style={{ width: `${(k.holders / most) * 100}%` }} /></div>
              <p className="mt-1 text-sm">
                <b>{k.holders}</b> wallet(s){k.independent < k.holders ? ` (${t("{n} independent", { n: k.independent })})` : ""}
                {k.boughtSol > 0 ? ` · ${formatAmount(k.boughtSol, 2)} SOL` : ""}{k.boughtUsd > 0 ? ` · ${formatAmount(k.boughtUsd, 0)} USD` : ""}
                {k.exited > 0 ? <span className="text-warn"> · {t("{n} already sold", { n: k.exited })}</span> : null}
              </p>
              {(() => {
                const then = extras?.entryCap.get(k.mint);
                const now = extras?.quotes.get(k.mint)?.marketCapUsd;
                const risk = extras?.risks.get(k.mint);
                const oneGroup = k.holders > 1 && k.independent === 1;
                return (
                  <>
                    {then || now ? (
                      <p className="text-sm" title={t("Estimated from the price paid and total supply; SOL is converted at today’s price")}>
                        Market cap: {then ? <>{t("first buy about")} <b>{money(then)}</b></> : t("at first buy unknown")}{now ? <> · {t("now")} <b>{money(now)}</b></> : ""}
                      </p>
                    ) : null}
                    {oneGroup ? <p className="text-xs text-warn">⚠ {t("All these buyers belong to one linked group.")}</p> : null}
                    {risk?.warnings.map((w) => <p key={w} className="text-xs text-bad">⚠ {warningText(t, w)}</p>)}
                    {extras && !risk?.checked ? <p className="text-xs text-muted">{t("Token risks not checked.")}</p> : null}
                  </>
                );
              })()}
              <p className="text-xs text-muted">{t("first buy")} {formatDateTime(k.firstBuyAt)} ({ago(t, k.firstBuyAt)}) · {t("latest")} {formatDateTime(k.lastBuyAt)}</p>
              <BuySteps from={data.from.toISOString()} to={data.now.toISOString()} joins={k.buyers.map((b) => ({ at: b.firstBuyAt, name: data.nameOf(b.address) }))} />
              {(() => {
                const d = data.devInfo.get(k.mint);
                return d ? (
                  <p className="mt-1 text-xs">
                    <Badge tone={d.sold ? "bad" : "warn"}>★ DEV</Badge>{" "}
                    <Link className="underline" href={`/wallets/${d.walletId}`}>{data.nameOf(d.address)}</Link>
                    {d.sold ? <b className="text-bad"> {t("sold on {when}", { when: formatDateTime(d.sold) })}</b> : <span className="text-muted"> {t("no dev sale seen in loaded data")}</span>}
                  </p>
                ) : null;
              })()}
              <ul className="mt-2 flex flex-wrap gap-1.5">
                {k.buyers.slice(0, 12).map((b) => {
                  const id = data.walletIdOf(b.address);
                  const chip = (
                    <>
                      {data.devs.has(b.address) ? <b className="text-warn" title={t("created a token that was analyzed")}>DEV </b> : null}
                      {data.bots.has(b.address) ? <b className="text-bad" title={t("usually sells within a minute of buying")}>BOT </b> : null}
                      {(() => {
                        const op = data.ops.operatorOf.get(b.address);
                        if (op && (op.proof === "proven" || op.proof === "repeated")) return <span title={`${t(PROOF_TEXT[op.proof].label)}: ${t("{n} tokens won", { n: op.tokensWon.length })}`} aria-label={t("won repeatedly")}>★ </span>;
                        return data.winners.has(b.address) || op?.proof === "one-off" ? <span title={t(PROOF_TEXT["one-off"].help)} aria-label={t("one win, may be luck")}>☆ </span> : null;
                      })()}
                      {data.ops.newWallets.has(b.address) ? <b className="text-info">NEW </b> : null}
                      {data.nameOf(b.address)}{data.ops.trails.has(b.address) ? <span className="text-muted"> ← {data.nameOf(data.ops.trails.get(b.address)!.main)}</span> : b.clusterKey ? " ⛓" : ""}{b.exited ? ` (${t("sold")})` : ""}
                    </>
                  );
                  return (
                    <li key={b.address} className={`rounded-full border border-line px-2 py-0.5 text-xs ${b.exited ? "text-muted line-through" : ""}`}>
                      {id ? <Link href={`/wallets/${id}`} className="hover:underline">{chip}</Link> : chip}
                    </li>
                  );
                })}
                {k.buyers.length > 12 ? <li className="text-xs text-muted">+{k.buyers.length - 12}</li> : null}
              </ul>
            </li>
          ))}
        </ul>
      )}

      <p className="text-xs text-muted">
        {t("★ won on 2+ tokens (main wallet and the wallets it paid together) · ☆ one win, may be luck · ← paid by that main wallet · ⛓ money-linked (linked wallets are counted once). Several wallets buying can come before a price rise, and can also be one team setting a trap. Check the token yourself; this is not advice.")}
        {data.truncated ? ` ${t("Only the newest 500 trades were read.")}` : ""}
      </p>

      <details className="text-sm">
        <summary className="cursor-pointer font-medium">{t("How to make alerts arrive faster")}</summary>
        <div className="mt-2 space-y-2">
          <p>{t("Checking asks for each wallet about every 15 minutes (set on the Settings page). For alerts within seconds, let Helius push the trades:")}</p>
          <ol className="list-decimal space-y-1 pl-5">
            <li>{t("On the server set this variable (a random value of 24+ characters), then redeploy:")} <code className="font-mono">SMIA_WEBHOOK_SECRET</code> {data.webhookReady ? <Badge tone="good">{t("set")}</Badge> : <Badge>{t("not set")}</Badge>}</li>
            <li>{t("In the Helius dashboard create a webhook: type enhanced, transaction types SWAP and TRANSFER, put the same value in its authentication header, and use this URL:")} <code className="break-all font-mono">https://your-site/api/webhooks/helius</code></li>
            <li>{t("Paste the followed addresses into it. Update the list when you follow more wallets. With TRANSFER on, a watched main wallet’s new receivers are followed at once; their later trades arrive by normal checking until you add them to the list.")}</li>
          </ol>
          {data.followed.length ? <p className="flex items-center gap-2">{t("Followed addresses")} ({data.followed.length}) <CopyButton value={data.followed.join("\n")} label={t("Copy all followed addresses")} /></p> : null}
          <p className="text-xs text-muted">{t("Helius charges credits for each pushed transaction; the app’s daily call cap does not cover those.")}</p>
        </div>
      </details>
    </section>
  );
}
