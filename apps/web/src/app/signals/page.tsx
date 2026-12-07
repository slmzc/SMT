import { LiveRefresh } from "@/components/live-refresh";
import type { Metadata } from "next";
import Link from "next/link";
import { shortAddress } from "@smia/shared";
import { TokenLabel } from "@/components/token-label";
import { getTokenNames } from "@/lib/token-names";
import { getSignalRepository, getWalletMonitorRepository } from "@/lib/repository";
import { getConsensusSettings } from "@/lib/runtime-settings";
import { formatDateTime } from "@/lib/format";
import { Badge, EmptyState, Notice, PageHeader } from "@/components/ui";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { recomputeSignalsAction } from "./actions";
import { T } from "@/components/t";
import { AiSignalSection } from "@/components/ai-signal-section";
import { isAiEnabled } from "@/lib/ai-service";

export const metadata: Metadata = { title: "Signals" };
export const dynamic = "force-dynamic";

export default async function SignalsPage() {
  const consensus = await getConsensusSettings();
  const [signals, control] = await Promise.all([(await getSignalRepository()).list(50), (await getWalletMonitorRepository()).getControl()]);
  const ordered = [...signals].sort((a, b) => Number(b.status === "active") - Number(a.status === "active"));
  const now = new Date().toISOString();
  const tokens = await getTokenNames(ordered.map((s) => s.mint));

  return (
    <>
      <PageHeader
        title={<T s={"Signals"} />}
        subtitle={`Independent Qualified and Elite wallets buying the same token within ${Number((consensus.windowMinutes / 60).toFixed(2))} hours. Wallets in one cluster count once. Research input only, not a recommendation.`}
        actions={
          <>
            <LiveRefresh />
            <ActionForm action={recomputeSignalsAction}>
              <SubmitButton className="btn btn-primary"><T s={"Recalculate"} /></SubmitButton>
            </ActionForm>
          </>
        }
      />
      <div className="space-y-4">
        {control.paused ? (
          <Notice tone="warn" title={<T s={"Monitoring is paused"} />}>Signals are built from monitored activity. <Link href="/activity" className="underline"><T s={"Start monitoring"} /></Link> to collect new buys.</Notice>
        ) : null}
        {ordered.length === 0 ? (
          <EmptyState title={<T s={"No signals"} />}>A signal needs at least {consensus.minGroups} independent qualified buyers of one token.</EmptyState>
        ) : (
          ordered.map((s) => {
            const stale = s.status === "active" && s.expiresAt <= now;
            return (
              <section key={s.id} className="card card-pad space-y-2 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="flex items-center gap-2">
                    <TokenLabel mint={s.mint} tokens={tokens} />
                    <a href={`https://solscan.io/token/${encodeURIComponent(s.mint)}`} target="_blank" rel="noreferrer" className="text-xs underline"><T s={"explorer ↗"} /></a>
                  </span>
                  <div className="flex gap-2">
                    <Badge tone={s.level === "strong" ? "good" : "neutral"}>{s.level}</Badge>
                    <Badge tone={s.risk === "pass" ? "good" : s.risk === "fail" ? "bad" : "warn"}>screen: {s.risk.replace("_", " ")}</Badge>
                    <Badge tone={s.status === "active" && !stale ? "good" : "neutral"}>{stale ? "out of date: recalculate" : s.status}</Badge>
                  </div>
                </div>
                <div>
                  Confidence {s.confidence.toFixed(2)} • data completeness {s.completeness.toFixed(2)} • {s.walletCount} wallets / {s.groupCount} independent • spread {s.spreadMinutes} min •
                  net (estimated) {s.netSol} SOL{s.netUsd ? `, ${s.netUsd} USD` : ""}
                </div>
                <ul className="list-disc pl-5 text-muted">{s.explanation.map((x) => <li key={x}>{x}</li>)}</ul>
                <ul>
                  {s.evidence.map((e) => (
                    <li key={e.walletId}>
                      <Link href={`/wallets/${e.walletId}`} className="font-mono underline">{shortAddress(e.address)}</Link> {e.tier}, {e.buys} buy(s), {e.sells} sell(s), first {formatDateTime(e.firstBuyAt)}
                      {e.clusterKey ? " • clustered" : ""}{e.counted ? "" : " • not counted"} •{" "}
                      {e.signatures[0] ? <a href={`https://solscan.io/tx/${encodeURIComponent(e.signatures[0])}`} target="_blank" rel="noreferrer" className="underline"><T s={"transaction"} /></a> : null}
                    </li>
                  ))}
                </ul>
                {s.status === "active" && !stale ? (
                  <AiSignalSection
                    aiEnabled={isAiEnabled()}
                    tokenSymbol={tokens.get(s.mint)?.symbol ?? "???"}
                    tokenName={tokens.get(s.mint)?.name ?? ""}
                    walletCount={s.walletCount}
                    walletLabels={s.evidence.map((e) => e.tier)}
                    windowHours={consensus.windowMinutes / 60}
                    riskStatus={s.risk}
                  />
                ) : null}
                <div className="text-xs text-muted">
                  Revision {s.revision} • updated {formatDateTime(s.updatedAt)} • {s.status === "active" ? `lapses by ${formatDateTime(s.expiresAt)}` : s.closedReason}
                </div>
              </section>
            );
          })
        )}
      </div>
    </>
  );
}
