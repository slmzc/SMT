import type { Metadata } from "next";
import { PageHeader, Badge } from "@/components/ui";
import { T } from "@/components/t";
import { BtcDashboard, type BtcDashboardProps } from "@/components/btc-charts";
import { getRuntimeConfig } from "@/lib/runtime-settings";
import {
  getBtcPriceHistory, getBtcVolumeHistory, getBtcDerivatives,
  getFearGreedHistory, computeBtcAnalysis, getDemoBtcData,
  clearErrors, getLastErrors,
} from "@/lib/btc-data";

export const metadata: Metadata = { title: "BTC Analysis" };
export const dynamic = "force-dynamic";
export const maxDuration = 30;

export default async function BtcAnalysisPage() {
  const cfg = await getRuntimeConfig();
  const isDemo = cfg.mode === "demo";

  let price, fearGreed, volumes, exchanges;
  let fetchErrors: string[] = [];

  if (isDemo) {
    const demo = getDemoBtcData();
    price = demo.price;
    fearGreed = demo.fearGreed;
    volumes = demo.volumes;
    exchanges = demo.exchanges;
  } else {
    clearErrors();
    [price, fearGreed, volumes, exchanges] = await Promise.all([
      getBtcPriceHistory(30),
      getFearGreedHistory(30),
      getBtcVolumeHistory(30),
      getBtcDerivatives(),
    ]);
    fetchErrors = getLastErrors();
  }

  const analysis = computeBtcAnalysis({ price, exchanges, fearGreed, volumes });

  const updatedAt = new Date().toLocaleString("en-GB", {
    day: "2-digit", month: "short", year: "numeric",
    hour: "2-digit", minute: "2-digit", hour12: false,
  });

  const props: BtcDashboardProps = {
    analysis, price, fearGreed, volumes, exchanges, isDemo, updatedAt, fetchErrors,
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
        subtitle={<T s={"Bitcoin market analysis — exchange comparison, fear & greed index, volume trends and direction signals"} />}
      />
      <BtcDashboard {...props} />
    </div>
  );
}
