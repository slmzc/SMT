import type { Metadata } from "next";
import { EmptyState, PageHeader } from "@/components/ui";
import { T } from "@/components/t";
import { getRepository } from "@/lib/repository";
import { loadWalletFundFlow } from "@/lib/fund-flow-loader";
import { FundFlowDiagram } from "@/components/viz/fund-flow";
import { shortAddress } from "@smia/shared";
import Link from "next/link";

export const metadata: Metadata = { title: "Fund Flow" };
export const dynamic = "force-dynamic";

export default async function FlowPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const walletId = Array.isArray(sp.wallet) ? sp.wallet[0] : sp.wallet;

  if (!walletId) {
    // Show all wallets with relationships as starting points
    const repo = await getRepository();
    const wallets = await repo.listWallets({ pageSize: 50 });
    return (
      <>
        <PageHeader
          title={<T s={"Fund Flow Visualization"} />}
          subtitle={<T s={"Select a wallet to visualize its fund flow. Shows SOL transfers as a Sankey diagram."} />}
        />
        <div className="space-y-3">
          {wallets.items.length === 0 ? (
            <EmptyState title={<T s={"No wallets yet"} />}><T s={"Add wallets first to visualize fund flow."} /></EmptyState>
          ) : (
            <div className="card card-pad">
              <div className="mb-3 text-sm font-medium"><T s={"Choose a wallet to view its fund flow"} /></div>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {wallets.items.slice(0, 30).map((w) => (
                  <Link
                    key={w.id}
                    href={`/flow?wallet=${w.id}`}
                    className="rounded-xl border border-line/40 px-3 py-2.5 text-xs transition-colors hover:border-accent hover:bg-raised/50"
                  >
                    <div className="font-medium">{w.displayLabel || shortAddress(w.address, 6, 4)}</div>
                    <div className="text-muted">{w.chain} · {shortAddress(w.address, 6, 4)}</div>
                  </Link>
                ))}
              </div>
            </div>
          )}
        </div>
      </>
    );
  }

  const result = await loadWalletFundFlow(walletId);
  if (!result) {
    return (
      <>
        <PageHeader title={<T s={"Fund Flow Visualization"} />} />
        <EmptyState title={<T s={"Wallet not found"} />}><T s={"The specified wallet does not exist."} /></EmptyState>
      </>
    );
  }

  const { data, walletAddress } = result;

  return (
    <>
      <PageHeader
        title={<><T s={"Fund Flow"} /> — {shortAddress(walletAddress, 6, 4)}</>}
        subtitle={<T s={"Interactive Sankey diagram of SOL flow between connected wallets. Hover to highlight paths."} />}
      />
      <div className="space-y-5">
        {data.edges.length === 0 ? (
          <EmptyState title={<T s={"No fund flow data"} />}>
            <T s={"Run relationship tracing on this wallet first to discover fund flows."} />
          </EmptyState>
        ) : (
          <FundFlowDiagram data={data} />
        )}

        <div className="flex gap-2 text-xs text-muted">
          <Link href={`/wallets/${walletId}`} className="text-accent hover:underline">← <T s={"Back to wallet"} /></Link>
          <span>·</span>
          <Link href={`/relationships?wallet=${walletId}`} className="text-accent hover:underline"><T s={"Relationship Explorer"} /></Link>
        </div>
      </div>
    </>
  );
}
