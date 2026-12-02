import type { Metadata } from "next";
import Link from "next/link";
import { shortAddress, type Chain, type TokenRecord, type TokenStatus } from "@smia/shared";
import { getTokenRepository } from "@/lib/repository";
import { AddTokenForm } from "@/components/add-token-form";
import { Badge, EmptyState, PageHeader } from "@/components/ui";
import { formatDateTime, formatSupply } from "@/lib/format";
import { getTokenSupplies } from "@/lib/token-supply";
import { T, TOption } from "@/components/t";

export const metadata: Metadata = { title: "Token Intelligence" };
export const dynamic = "force-dynamic";

function one(sp: Record<string, string | string[] | undefined>, key: string) {
  const value = Array.isArray(sp[key]) ? sp[key]?.[0] : sp[key];
  return value ?? "";
}

export default async function TokensPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const q = {
    q: one(sp, "q") || undefined,
    chain: (one(sp, "chain") || undefined) as Chain | undefined,
    status: (one(sp, "status") || "active") as TokenStatus | "all",
    page: Number(one(sp, "page") || 1) || 1,
  };
  const data = await (await getTokenRepository()).listTokens(q);
  const supplies = await getTokenSupplies(data.items.filter((t) => t.chain === "solana").map((t) => t.address));
  return (
    <>
      <PageHeader
        title={<T s={"Token Intelligence"} />}
        subtitle={<T s={"Manual token intake creates a persistent Token/Asset research record. A contract or mint address is never stored as a wallet."} />}
      />
      <div className="space-y-4">
        <AddTokenForm />
        <form method="get" className="card card-pad grid gap-3 sm:grid-cols-[1.5fr_160px_160px_auto] sm:items-end" role="search">
          <div>
            <label className="label" htmlFor="t-q"><T s={"Search"} /></label>
            <input id="t-q" name="q" defaultValue={q.q} className="input" placeholder="Address, symbol or name" />
          </div>
          <div>
            <label className="label" htmlFor="t-chain"><T s={"Chain"} /></label>
            <select id="t-chain" name="chain" defaultValue={q.chain ?? ""} className="input">
              <TOption value="" s={"All"} />
              <TOption value="solana" s={"Solana"} />
              <TOption value="base" s={"Base"} />
              <TOption value="ethereum" s={"Ethereum"} />
              <option value="bnb">BNB</option>
            </select>
          </div>
          <div>
            <label className="label" htmlFor="t-status"><T s={"Status"} /></label>
            <select id="t-status" name="status" defaultValue={q.status} className="input">
              <TOption value="active" s={"active"} />
              <TOption value="archived" s={"archived"} />
              <TOption value="excluded" s={"excluded"} />
              <TOption value="all" s={"all"} />
            </select>
          </div>
          <button className="btn btn-primary" type="submit"><T s={"Apply"} /></button>
        </form>
        {data.items.length === 0 ? (
          <EmptyState title={<T s={"No token research records yet"} />}><T s={"Add a token contract or Solana mint address to begin research."} /></EmptyState>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-line">
            <table className="w-full min-w-[42rem] text-left text-xs">
              <thead className="bg-raised text-muted">
                <tr><th className="px-2 py-1.5"><T s={"Token"} /></th><th className="px-2 py-1.5"><T s={"Total supply"} /></th><th className="px-2 py-1.5"><T s={"Chain"} /></th><th className="px-2 py-1.5"><T s={"Status"} /></th><th className="px-2 py-1.5"><T s={"Intakes"} /></th><th className="px-2 py-1.5"><T s={"Last seen"} /></th></tr>
              </thead>
              <tbody>
                {data.items.map((t: TokenRecord) => (
                  <tr key={t.id} className="border-t border-line">
                    <td className="px-2 py-1.5">
                      <Link href={`/tokens/${t.id}`} className="font-medium hover:underline">{t.symbol ?? t.name ?? shortAddress(t.address)}</Link>
                      <div className="font-mono text-[11px] text-muted" title={t.address}>{shortAddress(t.address, 6, 6)}</div>
                    </td>
                    <td className="px-2 py-1.5 tabular-nums">{supplies.has(t.address) ? formatSupply(supplies.get(t.address)!.supply) : "—"}</td>
                    <td className="px-2 py-1.5">{t.chain}</td>
                    <td className="px-2 py-1.5"><Badge tone={t.status === "active" ? "good" : "neutral"}>{t.status}</Badge></td>
                    <td className="px-2 py-1.5 tabular-nums">{t.intakeCount}</td>
                    <td className="px-2 py-1.5 whitespace-nowrap text-muted">{formatDateTime(t.lastSeenAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}
