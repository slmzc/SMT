import type { Metadata } from "next";
import { PageHeader, Badge } from "@/components/ui";
import { T } from "@/components/t";
import { BtcDashboard, type BtcDashboardProps } from "@/components/btc-charts";
import { getRuntimeConfig } from "@/lib/runtime-settings";
import {
  getBtcPriceHistory, getBtcOiHistory, getBtcFundingHistory,
  getBtcLongShortRatio, getBtcLiquidationHistory, getBtcTakerVolume,
  getBtcOrderBookDepth, computeBtcAnalysis, getDemoBtcData,
  clearErrors, getLastErrors,
} from "@/lib/btc-data";

export const metadata: Metadata = { title: "BTC Analysis" };
export const dynamic = "force-dynamic";
export const maxDuration = 30;

export default async function BtcAnalysisPage() {
  const cfg = await getRuntimeConfig();
  const isDemo = cfg.mode === "demo";

  let price, oi, funding, longShort, liquidations, takerVol, orderBook;
  let fetchErrors: string[] = [];

  if (isDemo) {
    const demo = getDemoBtcData();
    price = demo.price;
    oi = demo.oi;
    funding = demo.funding;
    longShort = demo.longShort;
    liquidations = demo.liquidations;
    takerVol = demo.takerVol;
    orderBook = demo.orderBook;
  } else {
    clearErrors();
    // Fetch all data in parallel
    [price, oi, funding, longShort, liquidations, takerVol, orderBook] = await Promise.all([
      getBtcPriceHistory("4h", 100),
      getBtcOiHistory("4h", 100),
      getBtcFundingHistory("4h", 100),
      getBtcLongShortRatio("4h", 50),
      getBtcLiquidationHistory("4h", 50),
      getBtcTakerVolume("4h", 50),
      getBtcOrderBookDepth("4h", 50),
    ]);
    fetchErrors = getLastErrors();
  }

  const analysis = computeBtcAnalysis({ price, oi, funding, longShort, liquidations, takerVol, orderBook });

  const updatedAt = new Date().toLocaleString("en-GB", {
    day: "2-digit", month: "short", year: "numeric",
    hour: "2-digit", minute: "2-digit", hour12: false,
  });

  const props: BtcDashboardProps = {
    analysis, price, oi, funding, longShort, liquidations, takerVol, orderBook, isDemo, updatedAt,
    fetchErrors,
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title={
          <span className="flex items-center gap-2">
            <span className="text-2xl">₿</span>
            <T s={"BTC Analysis"} />
            {isDemo ? <Badge tone="bad"><T s={"synthetic"} /></Badge> : <Badge tone="good">LIVE</Badge>}
          </span>
        }
        subtitle={<T s={"Bitcoin derivatives analysis — open interest, funding, liquidations, long/short ratio and direction signals"} />}
      />
      <BtcDashboard {...props} />
    </div>
  );
}
