import { portfolioTotal, type ExploreRef, type PortfolioChain } from "@smia/shared";
import { PortfolioView } from "./portfolio-view";
import { T } from "./t";

const usdText = (n: number) => `$${new Intl.NumberFormat("en-US", { notation: n >= 10_000 ? "compact" : "standard", maximumFractionDigits: 2 }).format(n)}`;

/** The total, for the corner of a page header. Waits for the scan on its own, so the page does not. */
export async function NetWorthFigure({ scan }: { scan: Promise<PortfolioChain[] | null> }) {
  const chains = await scan;
  return (
    <div className="text-right">
      <p className="text-[11px] uppercase tracking-wide text-muted"><T s={"Net Worth"} /></p>
      <p className="text-2xl font-bold tabular-nums">{chains ? usdText(portfolioTotal(chains)) : "—"}</p>
    </div>
  );
}

export async function PortfolioSection({ scan, address, trail, syncChain = false }: { scan: Promise<PortfolioChain[] | null>; address: string; trail?: ExploreRef[]; syncChain?: boolean }) {
  const chains = await scan;
  if (!chains) return <p className="text-sm text-muted"><T s={"Balances were not read: no live provider, or today’s budget is used up."} /></p>;
  return <PortfolioView chains={chains} address={address} trail={trail} syncChain={syncChain} />;
}

