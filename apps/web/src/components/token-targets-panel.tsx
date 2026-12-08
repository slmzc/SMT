"use client";

import { useActionState } from "react";
import Link from "next/link";
import { shortAddress, type DiscoveryTarget } from "@smia/shared";
import {
  addTokenTargetAction,
  deleteTokenTargetAction,
  scanHoldersAction,
  scanTokenAction,
  toggleTokenTargetAction,
  type HolderScanState,
  type TargetActionState,
  type TokenScanState,
} from "@/app/radar/actions";
import { Badge, EmptyState, Notice } from "./ui";
import { formatDateTime } from "@/lib/format";
import { T } from "@/components/t";

export function TokenTargetsPanel({
  targets,
  liveMode,
  hasProvider,
}: {
  targets: DiscoveryTarget[];
  liveMode: boolean;
  hasProvider: boolean;
}) {
  const [addState, addAction, adding] = useActionState<TargetActionState | null, FormData>(addTokenTargetAction, null);
  const [scanState, scanAction, scanning] = useActionState<TokenScanState | null, FormData>(scanTokenAction, null);
  const [holderState, holderAction, scanningHolders] = useActionState<HolderScanState | null, FormData>(scanHoldersAction, null);
  const canScan = liveMode && hasProvider;
  const r = scanState?.report;

  return (
    <section className="card card-pad" aria-labelledby="targets-h">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 id="targets-h" className="text-sm font-semibold">
          Token targets &amp; scan <span className="ml-1 font-normal text-muted"><T s={"· Solana · 1 fetch → 3 sources"} /></span>
        </h2>
        <Badge tone="neutral"><T s={"6h cooldown · max 10 pages/scan"} /></Badge>
      </div>
      <p className="text-xs text-muted"><T s={"Add Solana token mints to scan for early buyers, launch participants and top traders (SOL & USD volumes ranked separately). SOL, USDC and USDT are ignored automatically."} /></p>

      {!liveMode ? (
        <div className="mt-3">
          <Notice tone="warn" title={<T s={"Token scanning is disabled in demo mode"} />}><T s={"You can test adding/validating token targets, while live Helius scans only run in live mode so real chain data never mixes with synthetic data."} /></Notice>
        </div>
      ) : !hasProvider ? (
        <div className="mt-3">
          <Notice tone="warn" title={<T s={"Provider key required for token scans"} />}>
            Set the Helius provider key on the server (<code className="font-mono text-xs">HELIUS{"_"}API{"_"}KEY</code>) to scan targets.
          </Notice>
        </div>
      ) : null}

      <form action={addAction} className="mt-3 grid gap-3 sm:grid-cols-[1fr_200px_auto] sm:items-end">
        <div>
          <label className="label" htmlFor="target-mint"><T s={"Solana token mint"} /></label>
          <input id="target-mint" name="mint" required maxLength={100} placeholder="Base58 token mint address" className="input font-mono text-xs" />
        </div>
        <div>
          <label className="label" htmlFor="target-label"><T s={"Label (optional)"} /></label>
          <input id="target-label" name="label" maxLength={80} placeholder="e.g. JUP" className="input" />
        </div>
        <button type="submit" className="btn btn-primary" disabled={adding}>
          {adding ? <T s={"Saving…"} /> : <T s={"Add target"} />}
        </button>
      </form>
      {addState ? <p role="status" className={`mt-2 text-sm ${addState.ok ? "text-good" : "text-bad"}`}>{addState.message}</p> : null}

      <div className="mt-4">
        {targets.length === 0 ? (
          <EmptyState title={<T s={"No token targets yet"} />}><T s={"Add a Solana token mint above to register it for token-based discovery."} /></EmptyState>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-line">
            <table className="w-full min-w-[38rem] text-left text-xs">
              <thead className="bg-raised text-muted">
                <tr>
                  <th className="px-2 py-1.5"><T s={"Token"} /></th>
                  <th className="px-2 py-1.5"><T s={"Status"} /></th>
                  <th className="px-2 py-1.5"><T s={"Last scanned"} /></th>
                  <th className="px-2 py-1.5"><T s={"Actions"} /></th>
                </tr>
              </thead>
              <tbody>
                {targets.map((t) => (
                  <tr key={t.id} className="border-t border-line align-middle">
                    <td className="px-2 py-1.5">
                      <div className="font-medium">{t.label ?? shortAddress(t.mint)}</div>
                      <Link className="font-mono text-[11px] text-muted hover:text-accent hover:underline" href={`/search?q=${t.mint}`} title={t.mint}>{shortAddress(t.mint, 6, 6)}</Link>
                    </td>
                    <td className="px-2 py-1.5">
                      <Badge tone={t.enabled ? "good" : "neutral"}>{t.enabled ? <T s={"Enabled"} /> : <T s={"Disabled"} />}</Badge>
                    </td>
                    <td className="px-2 py-1.5 whitespace-nowrap tabular-nums text-muted">
                      {t.lastScannedAt ? formatDateTime(t.lastScannedAt) : <T s={"Never"} />}
                    </td>
                    <td className="px-2 py-1.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <form action={scanAction} className="flex items-center gap-1">
                          <input type="hidden" name="mint" value={t.mint} />
                          <input type="hidden" name="maxPages" value="10" />
                          <button type="submit" className="btn btn-primary" disabled={scanning || !canScan || !t.enabled}>
                            {scanning ? <T s={"Scanning…"} /> : <T s={"Scan now"} />}
                          </button>
                        </form>
                        <form action={holderAction} className="flex items-center gap-1">
                          <input type="hidden" name="mint" value={t.mint} />
                          <button type="submit" className="btn" disabled={scanningHolders || !canScan || !t.enabled}>
                            {scanningHolders ? <T s={"Holders…"} /> : <T s={"Scan holders"} />}
                          </button>
                        </form>
                        <form action={toggleTokenTargetAction}>
                          <input type="hidden" name="id" value={t.id} />
                          <input type="hidden" name="enabled" value={t.enabled ? "false" : "true"} />
                          <button type="submit" className="btn">{t.enabled ? <T s={"Disable"} /> : <T s={"Enable"} />}</button>
                        </form>
                        <form action={deleteTokenTargetAction}>
                          <input type="hidden" name="id" value={t.id} />
                          <button type="submit" className="btn"><T s={"Remove"} /></button>
                        </form>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {scanState ? (
        <p role="status" className={`mt-3 text-sm ${scanState.ok ? "text-good" : "text-bad"}`}>{scanState.message}</p>
      ) : null}
      {holderState ? (
        <p role="status" className={`mt-2 text-sm ${holderState.ok ? "text-good" : "text-bad"}`}>{holderState.message}</p>
      ) : null}

      {r ? (
        <div className="mt-3 space-y-2 rounded-lg border border-line bg-raised/50 p-3 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={r.launchReached ? "good" : "warn"}>{r.earlyBuyersLabel}</Badge>
            <Badge tone="info">{r.pagesFetched} / {r.maxPagesAllowed} page(s)</Badge>
            <Badge>{r.normalized.parsed} parsed · {r.normalized.ignored} ignored · {r.normalized.unparsed} unparsed</Badge>
            <Badge tone="neutral">{r.infrastructure.skippedTotal} infra excluded</Badge>
          </div>
          <div className="overflow-x-auto rounded border border-line bg-panel">
            <table className="w-full min-w-[30rem] text-left text-xs">
              <thead className="bg-raised text-muted">
                <tr><th className="px-2 py-1"><T s={"Source"} /></th><th className="px-2 py-1"><T s={"Offered"} /></th><th className="px-2 py-1"><T s={"New"} /></th><th className="px-2 py-1"><T s={"Known"} /></th><th className="px-2 py-1"><T s={"Dropped"} /></th></tr>
              </thead>
              <tbody>
                {r.sources.map((s) => (
                  <tr key={s.kind} className="border-t border-line">
                    <td className="px-2 py-1 font-medium">{s.label}</td>
                    <td className="px-2 py-1 tabular-nums">{s.candidates}{s.capped ? ` (+${s.capped} capped)` : ""}</td>
                    <td className="px-2 py-1 tabular-nums">{s.stats.created}</td>
                    <td className="px-2 py-1 tabular-nums">{s.stats.alreadyKnown}</td>
                    <td className="px-2 py-1 tabular-nums">{s.stats.dropped}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {r.notes.length ? (
            <ul className="list-disc space-y-0.5 pl-4 text-muted">
              {r.notes.map((n, i) => <li key={i}>{n}</li>)}
            </ul>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
