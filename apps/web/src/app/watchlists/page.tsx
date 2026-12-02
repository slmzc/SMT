import type { Metadata } from "next";
import Link from "next/link";
import { parseWalletQuery } from "@smia/shared";
import { getRepository } from "@/lib/repository";
import { WalletTable, buildHref } from "@/components/wallet-table";
import { PageHeader } from "@/components/ui";
import { T } from "@/components/t";

export const metadata: Metadata = { title: "Watchlists" };
export const dynamic = "force-dynamic";

export default async function WatchlistsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const parsed = parseWalletQuery(await searchParams);
  const view = parsed.monitored ? "monitored" : "watching";
  const q = { ...parsed, status: "all" as const, watchlisted: view === "watching" ? true : undefined, monitored: view === "monitored" ? true : undefined };
  const data = await (await getRepository()).listWallets(q);
  return (
    <>
      <PageHeader
        title={<T s={"Watchlists"} />}
        subtitle={<T s={"Wallets you flagged to watch or monitor. Token and cluster watchlists arrive with M7 and M6. Monitoring flags are stored now; automated monitoring starts with M9."} />}
      />
      <div className="mb-4 flex gap-2">
        <Link href="/watchlists" className={`btn ${view === "watching" ? "btn-primary" : ""}`}><T s={"Watching"} /></Link>
        <Link href={buildHref("/watchlists", {}, { monitored: true })} className={`btn ${view === "monitored" ? "btn-primary" : ""}`}><T s={"Monitored"} /></Link>
      </div>
      <WalletTable data={data} q={parsed} base="/watchlists" />
    </>
  );
}
