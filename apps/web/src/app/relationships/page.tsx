import type { Metadata } from "next";
import Link from "next/link";
import { ENTITY_KINDS, ENTITY_KIND_LABEL, RELATIONSHIP_TYPES, buildEntityIndex, pickFocus, shortAddress, utcDay, CHAINS, CHAIN_NAMES, chainSchema, chainTraceDefaults, isEvmChain, nativeSymbol, type Chain, type RelationshipType } from "@smia/shared";
import { getRepository } from "@/lib/repository";
import { getRuntimeConfig } from "@/lib/runtime-settings";
import { formatInt } from "@/lib/format";
import { Badge, EmptyState, Notice, PageHeader, Stat } from "@/components/ui";
import { ChainMark } from "@/components/chain-tag";
import { EdgeList } from "@/components/relationships";
import { RunLog } from "@/components/relationship-panel";
import { FlowSection } from "@/components/flow-section";
import { getEvmTokenNames, getTokenNames } from "@/lib/token-names";
import { addKnownEntityPlain, removeKnownEntityPlain } from "../wallets/actions";
import { T, TOption } from "@/components/t";
import { LiveRefresh } from "@/components/live-refresh";

export const metadata: Metadata = { title: "Relationship Explorer" };
export const dynamic = "force-dynamic";

type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export default async function RelationshipsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const typeRaw = one(sp.type);
  const type = RELATIONSHIP_TYPES.includes(typeRaw as RelationshipType) ? (typeRaw as RelationshipType) : undefined;
  const minRaw = Number(one(sp.min));
  const minConfidence = Number.isFinite(minRaw) && minRaw > 0 ? Math.min(minRaw, 1) : undefined;

  const chain: Chain = chainSchema.catch("solana").parse(one(sp.chain) ?? "solana");
  const cfg = await getRuntimeConfig();
  const repo = await getRepository();
  const [edges, entityList, runs, used] = await Promise.all([
    repo.listRelationships({ chain, type, minConfidence, limit: 100 }),
    repo.listKnownEntities(chain),
    repo.listTraceRuns({ limit: 10 }),
    repo.getProviderUsage(isEvmChain(chain) ? `alchemy:${chain}` : "helius", utcDay(new Date())),
  ]);
  const entities = buildEntityIndex(entityList);
  const lookup = await repo.lookupWallets(chain, [...new Set(edges.flatMap((e) => [e.from, e.to]))]);
  const assets = edges.flatMap((e) => e.evidence.map((x) => x.asset));
  const tokens = isEvmChain(chain) ? await getEvmTokenNames(chain, assets) : await getTokenNames(assets);
  const asked = one(sp.focus);
  const focus = asked && edges.some((e) => e.from === asked || e.to === asked) ? asked : pickFocus(edges, (a) => entities.has(chain, a));
  const observed = edges.filter((e) => e.basis === "observed").length;
  const demo = cfg.mode === "demo";

  return (
    <>
      <PageHeader
        title={<T s={"Relationship Explorer"} />}
        subtitle={<T s={"See who sent money to whom, as a picture. Every line is backed by transactions you can open."} />}
        actions={<LiveRefresh seconds={60} />}
      />
      <div className="mb-4">
        <Notice tone="warn" title={<T s={"Relationships are leads, not conclusions"} />}><T s={"A transfer, a shared funder or a shared counterparty does not show that one person controls several wallets. Observed edges and inferences are labelled separately, confidence is evidence strength only, and shared exchanges, routers and hubs never form relationships on their own."} /></Notice>
      </div>

      <nav aria-label="Chain" className="mb-3 flex flex-wrap gap-2">
        {CHAINS.map((c) => <Link key={c} className={`btn ${c === chain ? "btn-primary" : ""}`} href={`/relationships?chain=${c}`}><span className="inline-flex items-center gap-1"><ChainMark chain={c} />{CHAIN_NAMES[c]}</span></Link>)}
      </nav>

      <section aria-label="Summary" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label={<T s={"Relationships"} />} value={formatInt(edges.length)} hint={type || minConfidence ? "filtered view (max 100)" : "highest confidence first (max 100)"} />
        <Stat label={<T s={"Observed / inferred"} />} value={`${observed} / ${edges.length - observed}`} hint={<T s={"inferences are capped at lower confidence"} />} />
        <Stat label={<T s={"API calls today (resets 05:30 am)"} />} value={`${formatInt(used)} / ${formatInt(cfg.dailyApiCap)}`} hint={<T s={"hard cap, shared by trade history + tracing"} />} />
        <Stat label={<T s={"Known entities"} />} value={formatInt(entityList.length)} hint={<T s={"never expanded, never form clusters"} />} />
      </section>

      {focus ? (
        <section className="card card-pad mt-3" aria-labelledby="flow-h">
          <h2 id="flow-h" className="mb-2 text-sm font-semibold"><T s={"Connection picture"} /></h2>
          <FlowSection edges={edges} focus={focus} entities={entities} lookup={lookup} recenterBase={`/relationships?chain=${chain}&focus=`} />
        </section>
      ) : null}

      <section className="card card-pad mt-3" aria-labelledby="rel-list-h">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 id="rel-list-h" className="text-sm font-semibold"><T s={"All relationships"} /></h2>
          <form className="flex flex-wrap items-center gap-2" method="get">
            <input type="hidden" name="chain" value={chain} />
            <label className="sr-only" htmlFor="f-type"><T s={"Type"} /></label>
            <select id="f-type" name="type" defaultValue={type ?? ""} className="input !w-auto">
              <TOption value="" s={"All types"} />
              {RELATIONSHIP_TYPES.map((t) => <option key={t} value={t}>{t.replace("_", " ")}</option>)}
            </select>
            <label className="sr-only" htmlFor="f-min"><T s={"Minimum confidence"} /></label>
            <select id="f-min" name="min" defaultValue={minConfidence ? String(minConfidence) : ""} className="input !w-auto">
              <TOption value="" s={"Any confidence"} />
              <option value="0.3">≥ 30%</option>
              <option value="0.5">≥ 50%</option>
            </select>
            <button className="btn"><T s={"Filter"} /></button>
            {type || minConfidence ? <Link href={`/relationships?chain=${chain}`} className="btn"><T s={"Reset"} /></Link> : null}
          </form>
        </div>
        {edges.length === 0 ? (
          <EmptyState title={<T s={"No relationships yet"} />}>
            {demo ? <T s={"Demo data has none for this filter."} /> : <T s={"Open a wallet and run “Trace relationships”. Nothing is shown until a trace has produced evidence."} />}
          </EmptyState>
        ) : (
          <EdgeList edges={edges} lookup={lookup} entities={entities} tokens={tokens} canAdd={false} />
        )}
      </section>

      <div className="mt-3 grid gap-3 lg:grid-cols-2">
        <section className="card card-pad" aria-labelledby="ent-h">
          <h2 id="ent-h" className="text-sm font-semibold"><T s={"Known-entity registry"} /></h2>
          <p className="mb-3 mt-0.5 text-xs text-muted">
            Labelled infrastructure is never expanded by the tracer and can never form a relationship on its own. Built-in entries are public protocol programs only;
            add exchange, bridge, treasury and faucet addresses you have verified. Changes are audited.
            For labels from files or other sources, with provenance and conflict handling, use <Link href="/relationships/labels" className="underline"><T s={"Entity labels"} /></Link>.
          </p>
          <form action={addKnownEntityPlain} className="mb-3 grid gap-2 sm:grid-cols-[1fr_auto_auto]">
            <input type="hidden" name="chain" value={chain} />
            <div className="sm:col-span-3 grid gap-2 sm:grid-cols-[2fr_1fr_1fr_auto]">
              <div><label className="label" htmlFor="e-addr"><T s={"Address"} /></label><input id="e-addr" name="address" required maxLength={64} className="input font-mono" placeholder={`${CHAIN_NAMES[chain]} address`} /></div>
              <div><label className="label" htmlFor="e-kind"><T s={"Kind"} /></label>
                <select id="e-kind" name="kind" className="input">{ENTITY_KINDS.map((k) => <option key={k} value={k}>{ENTITY_KIND_LABEL[k]}</option>)}</select></div>
              <div><label className="label" htmlFor="e-label"><T s={"Label"} /></label><input id="e-label" name="label" required maxLength={80} className="input" placeholder="e.g. Exchange hot wallet" /></div>
              <div className="flex items-end"><button className="btn btn-primary w-full"><T s={"Add"} /></button></div>
            </div>
          </form>
          <ul className="max-h-72 space-y-1 overflow-y-auto text-sm">
            {entityList.map((e) => (
              <li key={e.address} className="flex flex-wrap items-center gap-2 rounded-lg border border-line px-3 py-1.5">
                <Badge tone="warn">{ENTITY_KIND_LABEL[e.kind]}</Badge>
                <span>{e.label}</span>
                <Link className="font-mono text-xs text-accent hover:underline" href={`/search?q=${e.address}`} title={e.address}>{shortAddress(e.address, 5, 5)}</Link>
                <span className="ml-auto flex items-center gap-2 text-[11px] text-muted">
                  {e.source}
                  {e.source !== "builtin" ? (
                    <form action={removeKnownEntityPlain}><input type="hidden" name="chain" value={e.chain} /><input type="hidden" name="address" value={e.address} /><button className="text-bad hover:underline" aria-label={`Remove ${e.label}`}><T s={"remove"} /></button></form>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        </section>

        <section className="card card-pad" aria-labelledby="runs-h">
          <h2 id="runs-h" className="text-sm font-semibold"><T s={"Tracing limits & audit log"} /></h2>
          <dl className="mb-3 mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
            <dt className="text-muted"><T s={"Default depth"} /></dt><dd><T s={"2 hops (max 3, explicit opt-in)"} /></dd>
            <dt className="text-muted"><T s={"Wallets per run"} /></dt><dd><T s={"12 default · 50 hard max"} /></dd>
            <dt className="text-muted"><T s={"API calls per run"} /></dt><dd><T s={"15 default · 60 hard max"} /></dd>
            <dt className="text-muted"><T s={"Daily API hard cap"} /></dt><dd>{formatInt(cfg.dailyApiCap)} calls (SMIA_DAILY_API_CAP)</dd>
            <dt className="text-muted"><T s={"Repeat-scan cooldown"} /></dt><dd><T s={"5 min per wallet"} /></dd>
            <dt className="text-muted"><T s={"Dust / frequency filter"} /></dt><dd>{chain === "solana" ? <T s={"< 0.005 SOL ignored; edge needs ≥ 0.1 SOL or ≥ 3 transfers"} /> : `< ${chainTraceDefaults(chain).minTransferSol} ${nativeSymbol(chain)} ignored; edge needs ≥ ${chainTraceDefaults(chain).minEdgeSol} ${nativeSymbol(chain)} or ≥ 3 transfers`}</dd>
            <dt className="text-muted"><T s={"Hub rule"} /></dt><dd><T s={"seen by ≥ 6 traced wallets → infrastructure"} /></dd>
          </dl>
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted"><T s={"Recent trace runs"} /></h3>
          <RunLog runs={runs} />
        </section>
      </div>
    </>
  );
}
