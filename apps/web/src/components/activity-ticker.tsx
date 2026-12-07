import Link from "next/link";
import type { EventRow } from "@/lib/activity-view";
import { ago } from "@/lib/lang";
import { getT } from "@/lib/lang-server";
import { TokenLabel } from "./token-label";
import type { TokenIdentity } from "@smia/shared";

export async function ActivityTicker({ rows, tokenNames, hasData }: { rows: EventRow[]; tokenNames: Map<string, TokenIdentity>; hasData: boolean }) {
  const t = await getT();
  return (
    <section className="card card-pad mb-5 animate-fade-in border-glow" aria-labelledby="ticker-h">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="radar-icon" aria-hidden />
          <h2 id="ticker-h" className="text-sm font-bold">{t("Latest trades by followed wallets")}</h2>
        </div>
        <Link href="/activity" className="btn text-xs">{t("All activity")} →</Link>
      </div>
      {rows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-line/50 py-8 text-center">
          <div className="text-2xl" aria-hidden>📡</div>
          <p className="mt-2 text-sm text-muted">{hasData ? t("Nothing yet. Start monitoring on the Live Activity page to see trades here.") : t("Activity is unavailable.")}</p>
        </div>
      ) : (
        <div className="space-y-0.5">
          {rows.map((r) => (
            <div key={r.id} className="ticker-row">
              <Link href={`/wallets/${r.walletId}`} className="font-mono text-xs text-accent hover:underline">{r.walletShort}</Link>
              <span className={`ticker-side ${r.side === "buy" ? "ticker-buy" : "ticker-sell"}`}>
                {r.side === "buy" ? "▲" : "▼"} {r.side === "buy" ? t("bought") : t("sold")}
              </span>
              <TokenLabel mint={r.tokenMint} tokens={tokenNames} compact />
              <span className="text-sm text-fg/70">{r.priced ? t("for {amount}", { amount: r.quoteText }) : t("(swapped for another token)")}</span>
              <span className="ml-auto text-[11px] text-muted tabular-nums">{ago(t, r.blockTime)}</span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
