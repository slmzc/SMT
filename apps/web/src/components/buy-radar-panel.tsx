import Link from "next/link";
import { FRESH_MINUTES, PROOF_TEXT, RADAR_WINDOWS, type RadarLevel, type RadarWindow } from "@smia/shared";
import { followWinnersAction } from "@/app/radar-actions";
import type { loadBuyRadar, loadRadarExtras } from "@/lib/buy-radar";
import { formatAmount, formatDateTime, timeAgo } from "@/lib/format";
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

export function BuyRadarPanel({ data, window, extras, hideBots }: { data: Awaited<ReturnType<typeof loadBuyRadar>>; window: RadarWindow; extras: Awaited<ReturnType<typeof loadRadarExtras>> | null; hideBots: boolean }) {
  const most = Math.max(1, ...data.tokens.map((t) => t.holders));
  return (
    <section className="card card-pad mb-4 space-y-3" aria-labelledby="radar-h">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 id="radar-h" className="font-semibold">What your followed wallets are buying now</h2>
          <p className="text-xs text-muted">
            {data.followed.length} wallet(s) followed · {data.mains} main wallet(s) watched · last check {data.lastCheck ? `${formatDateTime(data.lastCheck)} (${timeAgo(data.lastCheck)})` : "never"} · redraws by itself
          </p>
        </div>
        <nav aria-label="Time window" className="flex flex-wrap gap-1">
          {(Object.keys(RADAR_WINDOWS) as RadarWindow[]).map((w) => (
            <Link key={w} href={`/?w=${w}${hideBots ? "&bots=hide" : ""}`} scroll={false} aria-current={w === window ? "true" : undefined} className={`btn ${w === window ? "btn-primary" : ""}`}>{w}</Link>
          ))}
          <Link href={`/?w=${window}${hideBots ? "" : "&bots=hide"}`} scroll={false} aria-pressed={hideBots} className={`btn ${hideBots ? "btn-primary" : ""}`} title="Wallets that usually sell within a minute of buying">Hide bots{data.bots.size ? ` (${data.bots.size})` : ""}</Link>
        </nav>
      </div>

      {data.synthetic ? <p className="text-xs font-medium text-bad">Demo: these buys are invented.</p> : null}
      <RadarLive canCheck={data.live} />
      {data.live && data.paused ? (
        <p className="text-sm text-warn">Scheduled checking is paused, so nothing is checked while this page is closed. <Link className="underline" href="/activity">Start monitoring</Link></p>
      ) : null}
      {data.unfollowedWinners > 0 ? (
        <form action={followWinnersAction} className="flex flex-wrap items-center gap-2 text-sm">
          <button type="submit" className="btn btn-primary">Follow wallets with 2+ wins</button>
          <span className="text-muted">{data.unfollowedWinners} not followed yet. {data.oneWinOnly > 0 ? `${data.oneWinOnly} with only one win are left out: that can be luck.` : ""}</span>
        </form>
      ) : null}

      {data.tokens.length === 0 ? (
        <p className="text-sm text-muted">
          No buys by followed wallets in the last {window}. {data.followed.length === 0 ? "Follow some wallets first: import them on the Wallet Database page, or follow your winning wallets." : "Trades are only seen from the moment a wallet is first checked."}
        </p>
      ) : (
        <ul className="grid gap-3 lg:grid-cols-2">
          {data.tokens.map((t) => (
            <li key={t.mint} className={`rounded-lg border-2 p-3 ${LEVEL[t.level].border}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <TokenLabel mint={t.mint} tokens={data.names} />
                <span className="flex gap-1">
                  <Badge tone={LEVEL[t.level].tone}>{LEVEL[t.level].text}</Badge>
                  {t.fresh > 0 ? <Badge tone="warn">{t.fresh} new in {FRESH_MINUTES}m</Badge> : null}
                </span>
              </div>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-raised" aria-hidden><div className="h-full bg-good" style={{ width: `${(t.holders / most) * 100}%` }} /></div>
              <p className="mt-1 text-sm">
                <b>{t.holders}</b> wallet(s){t.independent < t.holders ? ` (${t.independent} independent)` : ""}
                {t.boughtSol > 0 ? ` · ${formatAmount(t.boughtSol, 2)} SOL` : ""}{t.boughtUsd > 0 ? ` · ${formatAmount(t.boughtUsd, 0)} USD` : ""}
                {t.exited > 0 ? <span className="text-warn"> · {t.exited} already sold</span> : null}
              </p>
              {(() => {
                const then = extras?.entryCap.get(t.mint);
                const now = extras?.quotes.get(t.mint)?.marketCapUsd;
                const risk = extras?.risks.get(t.mint);
                const oneGroup = t.holders > 1 && t.independent === 1;
                return (
                  <>
                    {then || now ? (
                      <p className="text-sm" title="Estimated from the price paid and total supply; SOL is converted at today’s price">
                        Market cap: {then ? <>first buy about <b>{money(then)}</b></> : "at first buy unknown"}{now ? <> · now <b>{money(now)}</b></> : ""}
                      </p>
                    ) : null}
                    {oneGroup ? <p className="text-xs text-warn">⚠ All these buyers belong to one linked group.</p> : null}
                    {risk?.warnings.map((w) => <p key={w} className="text-xs text-bad">⚠ {w}</p>)}
                    {extras && !risk?.checked ? <p className="text-xs text-muted">Token risks not checked.</p> : null}
                  </>
                );
              })()}
              <p className="text-xs text-muted">first buy {formatDateTime(t.firstBuyAt)} ({timeAgo(t.firstBuyAt)}) · latest {formatDateTime(t.lastBuyAt)}</p>
              <BuySteps from={data.from.toISOString()} to={data.now.toISOString()} joins={t.buyers.map((b) => ({ at: b.firstBuyAt, name: data.nameOf(b.address) }))} />
              {(() => {
                const d = data.devInfo.get(t.mint);
                return d ? (
                  <p className="mt-1 text-xs">
                    <Badge tone={d.sold ? "bad" : "warn"}>★ DEV</Badge>{" "}
                    <Link className="underline" href={`/wallets/${d.walletId}`}>{data.nameOf(d.address)}</Link>
                    {d.sold ? <b className="text-bad"> sold on {formatDateTime(d.sold)}</b> : <span className="text-muted"> no dev sale seen in loaded data</span>}
                  </p>
                ) : null;
              })()}
              <ul className="mt-2 flex flex-wrap gap-1.5">
                {t.buyers.slice(0, 12).map((b) => {
                  const id = data.walletIdOf(b.address);
                  const chip = (
                    <>
                      {data.devs.has(b.address) ? <b className="text-warn" title="created a token that was analyzed">DEV </b> : null}
                      {data.bots.has(b.address) ? <b className="text-bad" title="usually sells within a minute of buying">BOT </b> : null}
                      {(() => {
                        const op = data.ops.operatorOf.get(b.address);
                        if (op && (op.proof === "proven" || op.proof === "repeated")) return <span title={`${PROOF_TEXT[op.proof].label}: ${op.tokensWon.length} tokens won`} aria-label="won repeatedly">★ </span>;
                        return data.winners.has(b.address) || op?.proof === "one-off" ? <span title={PROOF_TEXT["one-off"].help} aria-label="one win, may be luck">☆ </span> : null;
                      })()}
                      {data.ops.newWallets.has(b.address) ? <b className="text-info">NEW </b> : null}
                      {data.nameOf(b.address)}{data.ops.trails.has(b.address) ? <span className="text-muted"> ← {data.nameOf(data.ops.trails.get(b.address)!.main)}</span> : b.clusterKey ? " ⛓" : ""}{b.exited ? " (sold)" : ""}
                    </>
                  );
                  return (
                    <li key={b.address} className={`rounded-full border border-line px-2 py-0.5 text-xs ${b.exited ? "text-muted line-through" : ""}`}>
                      {id ? <Link href={`/wallets/${id}`} className="hover:underline">{chip}</Link> : chip}
                    </li>
                  );
                })}
                {t.buyers.length > 12 ? <li className="text-xs text-muted">+{t.buyers.length - 12}</li> : null}
              </ul>
            </li>
          ))}
        </ul>
      )}

      <p className="text-xs text-muted">
        ★ won on 2+ tokens (main wallet and the wallets it paid together) · ☆ one win, may be luck · ← paid by that main wallet · ⛓ money-linked (linked wallets are counted once). Several wallets buying can come before a price rise, and can also be one team setting a trap. Check the token yourself; this is not advice.
        {data.truncated ? " Only the newest 500 trades were read." : ""}
      </p>

      <details className="text-sm">
        <summary className="cursor-pointer font-medium">How to make alerts arrive faster</summary>
        <div className="mt-2 space-y-2">
          <p>Checking asks for each wallet about every 15 minutes (set on the Settings page). For alerts within seconds, let Helius push the trades:</p>
          <ol className="list-decimal space-y-1 pl-5">
            <li>On the server set <code className="font-mono">SMIA_WEBHOOK_SECRET</code> (a random value of 24+ characters), then redeploy. {data.webhookReady ? <Badge tone="good">set</Badge> : <Badge>not set</Badge>}</li>
            <li>In the Helius dashboard create a webhook: type <b>enhanced</b>, transaction types <b>SWAP</b> and <b>TRANSFER</b>, URL <code className="font-mono">https://your-site/api/webhooks/helius</code>, and put the same value in its authentication header.</li>
            <li>Paste the followed addresses into it. Update the list when you follow more wallets. With TRANSFER on, a watched main wallet’s new receivers are followed at once; their later trades arrive by normal checking until you add them to the list.</li>
          </ol>
          {data.followed.length ? <p className="flex items-center gap-2">Followed addresses ({data.followed.length}) <CopyButton value={data.followed.join("\n")} label="Copy all followed addresses" /></p> : null}
          <p className="text-xs text-muted">Helius charges credits for each pushed transaction; the app’s daily call cap does not cover those.</p>
        </div>
      </details>
    </section>
  );
}
