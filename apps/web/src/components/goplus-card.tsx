import type { EvmChain, GoPlusReport } from "@smia/shared";
import { loadGoPlus } from "@/lib/evm-intel";
import { formatDateTime, formatInt } from "@/lib/format";
import { getMarketSwitches } from "@/lib/market-switches";
import Link from "next/link";
import { Badge } from "./ui";
import { T } from "./t";

type Flag = "honeypot" | "cannotSellAll" | "cannotBuy" | "openSource" | "hiddenOwner" | "blacklist" | "mintable" | "pausable";
/** [field, label, the answer that deserves a warning] */
const FLAGS: [Flag, string, boolean][] = [
  ["honeypot", "Honeypot", true], ["cannotSellAll", "Cannot sell all", true], ["cannotBuy", "Cannot buy", true], ["blacklist", "Blacklist function", true],
  ["pausable", "Transfers can be paused", true], ["mintable", "More supply can be minted", true], ["hiddenOwner", "Hidden owner", true], ["openSource", "Source code published", false],
];

function Rows({ r }: { r: GoPlusReport }) {
  const row = (label: string, value: React.ReactNode, warn: boolean) => <li key={label} className="flex justify-between gap-3"><span><T s={label} /></span><Badge tone={warn ? "warn" : "neutral"}>{value}</Badge></li>;
  const tax = (label: string, v: number | null) => row(label, v === null ? <T s={"unknown"} /> : `${Math.round(v * 1000) / 10}%`, v !== null && v > 0.1);
  return (
    <ul className="space-y-1 text-sm">
      {FLAGS.map(([field, label, bad]) => row(label, r[field] === null ? <T s={"unknown"} /> : <T s={r[field] ? "yes" : "no"} />, r[field] === bad))}
      {tax("Buy tax", r.buyTax)}
      {tax("Sell tax", r.sellTax)}
      {row("Holders", r.holders === null ? <T s={"unknown"} /> : formatInt(r.holders), false)}
    </ul>
  );
}

/** An outside service's report, labelled as such. It is not this app's finding and not a safety verdict. */
export async function GoPlusCard({ chain, tokenId, token, again = false }: { chain: EvmChain; tokenId: string; token: string; again?: boolean }) {
  if (!(await getMarketSwitches()).goplus) return null;
  const stored = await loadGoPlus(chain, token, again);
  return (
    <section className="card card-pad space-y-2" aria-labelledby="gp-h">
      <h2 id="gp-h" className="text-sm font-semibold"><T s={"GoPlus risk report"} /></h2>
      {stored ? <Rows r={stored.data} /> : <p className="text-sm text-muted"><T s={"No GoPlus report: demo mode, the service did not answer, or it has none for this token. This does not mean the token is safe."} /></p>}
      <p className="text-xs text-muted"><T s={"Reported by GoPlus, an outside service. It can be wrong in both directions and is not a safety verdict."} /></p>
      {stored ? <p className="text-xs text-muted">{formatDateTime(stored.observedAt)}{stored.saved ? "" : " · Not saved: apply database migration 0034."}</p> : null}
      <Link className="text-xs underline" prefetch={false} href={`/tokens/${tokenId}?goplus=again`}><T s={"Search again"} /></Link>
    </section>
  );
}
