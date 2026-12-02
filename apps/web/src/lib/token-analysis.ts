import "server-only";
import {
  SyntheticTokenProvider, TokenAnalysisRefusedError, WINNER_SOURCE, analyzeBuyer, findEarlyBuyers, moneyFrontier, pendingBuyers, readMoneyWallet, storedCreator, tokenResults,
  type RelationshipEdge, type StoredEarlyBuyer, type TokenAnalysisDeps, type TokenRecord, type TokenResult,
} from "@smia/shared";
import { rebuildClusters } from "./clusters";
import { HeliusProvider } from "./helius";
import { logger } from "./logger";
import { detectWalletName } from "./sns";
import { getEarlyBuyerRepository, getRepository, getTokenRepository, getWalletLifecycleRepository } from "./repository";
import { getRuntimeConfig, getSettingValues } from "./runtime-settings";
import { reevaluateWallet } from "./wallet-lifecycle";

export { WINNER_SOURCE };

/** Wallets handled per request, to stay inside serverless time limits. */
const PER_STEP = 3;

export interface AnalysisStep {
  ok: boolean;
  done: boolean;
  message: string;
  processed: string[];
  failed: string[];
  total: number;
  remaining: number;
}

async function setup(tokenId: string) {
  const token = await (await getTokenRepository()).getToken(tokenId);
  if (!token) throw new TokenAnalysisRefusedError("Token not found.");
  if (token.chain !== "solana") throw new TokenAnalysisRefusedError("Buyer analysis works for Solana tokens only.");
  const cfg = await getRuntimeConfig();
  const demo = cfg.mode === "demo";
  if (!demo && (cfg.mode !== "live" || !cfg.heliusKey)) throw new TokenAnalysisRefusedError("This needs a connected database and HELIUS_API_KEY (see Providers).");
  const deps: TokenAnalysisDeps = {
    wallets: await getRepository(),
    earlyBuyers: await getEarlyBuyerRepository(),
    provider: demo ? new SyntheticTokenProvider(token.address) : new HeliusProvider(cfg.heliusKey!),
    evaluate: reevaluateWallet,
  };
  const topN = (await getSettingValues()).earlyBuyerTopN ?? 20;
  return { deps, input: { tokenId, mint: token.address, symbol: token.symbol, topN, dailyCap: cfg.dailyApiCap, synthetic: demo } };
}

const rebuild = () => rebuildClusters().catch((e) => logger.warn("cluster rebuild after analysis failed", { error: e instanceof Error ? e.message : String(e) }));

/** Pass-through wallets behind the buyers that still have to be read (so the main wallet can be found). */
async function moneyPending(deps: TokenAnalysisDeps, input: { tokenId: string; topN: number }, skip: ReadonlySet<string> = new Set()) {
  const buyers = (await deps.earlyBuyers.listForToken(input.tokenId, { limit: input.topN })).map((b) => ({ address: b.walletAddress, firstBuyAt: b.firstBuyAt }));
  return moneyFrontier(deps.wallets, buyers, skip);
}

/** One bounded step: first find the buyers, then analyze a few of them. The page calls it until `done`. */
export async function analyzeTokenStep(tokenId: string, find: boolean, skip: readonly string[]): Promise<AnalysisStep> {
  const fail = (message: string): AnalysisStep => ({ ok: false, done: true, message, processed: [], failed: [], total: 0, remaining: 0 });
  try {
    const { deps, input } = await setup(tokenId);
    // Wallets to read = ranked buyers, plus the creator when it is not one of them.
    const count = async () => {
      const dev = await storedCreator(deps.wallets, input.mint);
      const ranked = (await deps.earlyBuyers.countForToken(tokenId)).ranked;
      const extra = dev && !(await deps.earlyBuyers.listForToken(tokenId, { limit: input.topN })).some((b) => b.walletAddress === dev.address) ? 1 : 0;
      return ranked + extra;
    };
    if (find) {
      const r = await findEarlyBuyers(deps, input);
      const unread = (await pendingBuyers(deps, input)).length;
      const remaining = unread || (r.buyers ? (await moneyPending(deps, input)).length : 0);
      if (r.buyers === 0) {
        const why = r.transactions === 0
          ? "The provider returned no transactions for this mint."
          : `${r.transactions} transactions were read but no buy could be recognised${r.unparsed ? ` (${Object.entries(r.unparsedReasons).map(([k, v]) => `${v}× ${k}`).join(", ")})` : ""}.`;
        return fail(`No buyers found. ${r.rateLimited ? "The provider rate-limited the request; try again in a minute." : why}`);
      }
      const found = `Found ${r.buyers} early buyers${r.launchReached ? " from the token's first transactions" : " (earliest observed only)"}.${r.creator ? " The token's likely creator (dev) was identified." : ""}`;
      if (remaining === 0) await rebuild();
      return { ok: true, done: remaining === 0, message: remaining === 0 ? `${found} All were read in the last 24 hours. Analysis finished.` : found, processed: [], failed: [], total: await count(), remaining };
    }
    const pending = await pendingBuyers(deps, input, new Set(skip));
    if (!pending.length) {
      // Buyers are read: now follow the money back through wallets that only pass it on (up to 3 steps).
      const money = await moneyPending(deps, input, new Set(skip));
      const read: string[] = [];
      const missed: string[] = [];
      let outOfBudget = false;
      for (const address of money.slice(0, PER_STEP)) {
        try {
          if (!(await readMoneyWallet({ wallets: deps.wallets, provider: deps.provider, dailyCap: input.dailyCap, synthetic: input.synthetic }, address, "In the money path of an early buyer"))) {
            outOfBudget = true;
            break;
          }
          read.push(address);
        } catch (e) {
          logger.warn("money trail read failed", { error: e instanceof Error ? e.message : String(e) });
          missed.push(address);
        }
      }
      const left = outOfBudget ? 0 : (await moneyPending(deps, input, new Set([...skip, ...missed]))).length;
      if (!left) await rebuild();
      const base = await count();
      return {
        ok: true, done: left === 0, processed: read, failed: missed, total: base + left, remaining: left,
        message: outOfBudget ? "Analysis finished. Today's provider budget ran out before every money path was followed." : left ? `Following the money back: ${left} wallet(s) left…` : "Analysis finished.",
      };
    }
    const processed: string[] = [];
    const failed: string[] = [];
    for (const address of pending.slice(0, PER_STEP)) {
      try {
        await analyzeBuyer(deps, input, address);
        await detectWalletName(address);
        processed.push(address);
      } catch (e) {
        if (e instanceof TokenAnalysisRefusedError) return { ...fail(e.message), processed, failed };
        logger.warn("buyer analysis failed", { error: e instanceof Error ? e.message : String(e) });
        failed.push(address);
      }
    }
    let remaining = pending.length - processed.length - failed.length;
    if (remaining === 0) remaining = (await moneyPending(deps, input, new Set(skip))).length;
    if (remaining === 0) await rebuild();
    return { ok: true, done: remaining === 0, message: remaining ? `${remaining} wallets left…` : "Analysis finished.", processed, failed, total: await count(), remaining };
  } catch (e) {
    if (!(e instanceof TokenAnalysisRefusedError)) logger.error("token analysis failed", { error: e instanceof Error ? e.message : String(e) });
    return fail(e instanceof Error ? e.message : "Analysis failed.");
  }
}

export interface BuyerView {
  buyer: StoredEarlyBuyer;
  walletId: string | null;
  analyzed: boolean;
  /** Result on this token. */
  here: TokenResult | null;
  /** Other tokens this wallet won on. */
  otherWins: TokenResult[];
  tier: string | null;
}

/** Everything the token page draws, read from stored data only. */
export async function loadTokenBuyers(token: TokenRecord, buyers: readonly StoredEarlyBuyer[]) {
  const repo = await getRepository();
  const lifecycle = await getWalletLifecycleRepository();
  const edges: RelationshipEdge[] = [];
  const views: BuyerView[] = await Promise.all(
    buyers.filter((b) => !b.excluded).slice(0, 50).map(async (buyer) => {
      const w = await repo.findWallet(token.chain, buyer.walletAddress);
      if (!w) return { buyer, walletId: null, analyzed: false, here: null, otherWins: [], tier: null };
      const [trades, rel, state] = await Promise.all([
        repo.listTrades(w.id, 2000),
        repo.listRelationships({ chain: token.chain, address: w.address, limit: 50 }),
        lifecycle.get(w.id).catch(() => null),
      ]);
      edges.push(...rel);
      const results = tokenResults(trades);
      const complete = w.metricsSnapshots[0]?.coverage?.historyComplete === true;
      let here = results.find((r) => r.mint === token.address) ?? null;
      // With partial history a missing sale does not mean the tokens are still held.
      if (here?.verdict === "holding" && !complete) here = { ...here, verdict: "unknown" };
      return {
        buyer, walletId: w.id, analyzed: w.metricsSnapshots.length > 0,
        here,
        otherWins: results.filter((r) => r.mint !== token.address && r.verdict === "winner").sort((a, b) => (b.roiPct ?? 0) - (a.roiPct ?? 0)),
        tier: state?.state ?? null,
      };
    }),
  );
  const unique = new Map(edges.map((e) => [`${e.type}|${e.from}|${e.to}`, e]));
  return { views, edges: [...unique.values()] };
}
