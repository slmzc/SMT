import "server-only";
import { evaluateTokenQualification, effectiveQualification, tokenOverrideSchema, type EffectiveQualification, type TokenQualificationResult, type TokenRiskEvidence } from "@smia/shared";
import { loadConfig } from "./env";
import { logger } from "./logger";
import { getEarlyBuyerRepository, getTokenQualificationRepository, getTokenQualificationSettingsRepository, getTokenRepository, getTokenResearchRepository } from "./repository";
import { SolanaTokenRiskProvider } from "./token-risk";
import { leaseHelius, type CallTrigger } from "./provider-budget";

const UNKNOWN_RISK: TokenRiskEvidence = { mintAuthority: "unknown", freezeAuthority: "unknown", top1HolderPct: null, top10HolderPct: null };
/** getAccountInfo + getTokenLargestAccounts. */
const RISK_CALLS = 2;

/** Fetches on-chain risk evidence. A provider failure or an empty budget surfaces as `unknown` checks, never as a pass. */
async function loadRisk(chain: string, address: string, trigger: CallTrigger): Promise<{ risk: TokenRiskEvidence | undefined; error: string | null }> {
  const cfg = loadConfig();
  if (cfg.mode !== "live") return { risk: undefined, error: null }; // demo/synthetic tokens: no on-chain lookup
  try {
    if (cfg.heliusKey && chain === "solana") {
      const lease = await leaseHelius(RISK_CALLS, trigger);
      if (lease.granted < RISK_CALLS) {
        await lease.release();
        return { risk: { ...UNKNOWN_RISK }, error: "daily provider budget used up" };
      }
    }
    const risk = await new SolanaTokenRiskProvider(cfg.heliusKey).fetchRisk(chain, address);
    return { risk: risk ?? undefined, error: null };
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    logger.warn("token risk lookup failed", { error });
    return { risk: { ...UNKNOWN_RISK }, error };
  }
}

/** Evaluates the latest research snapshots plus on-chain risk evidence and stores a preliminary qualification result. */
export async function evaluateTokenQualificationById(tokenId: string, trigger: CallTrigger = "manual"): Promise<TokenQualificationResult> {
  const [tokens, research, qualifications] = await Promise.all([
    getTokenRepository(), getTokenResearchRepository(), getTokenQualificationRepository(),
  ]);
  const token = await tokens.getToken(tokenId);
  if (!token) throw new Error("Token not found");
  const [meta, market, riskRes, settings, buyerCounts] = await Promise.all([
    research.listMetadataSnapshots(tokenId, 1),
    research.listMarketSnapshots(tokenId, 1),
    loadRisk(token.chain, token.address, trigger),
    getTokenQualificationSettingsRepository().then((r) => r.get()),
    getEarlyBuyerRepository().then((r) => r.countForToken(tokenId)),
  ]);
  const md = market[0]?.metadata ?? {};
  const buys = md.buys24h;
  const sells = md.sells24h;
  const observedBuyers = buyerCounts.ranked + buyerCounts.excluded;
  const result = evaluateTokenQualification({
    liquidityUsd: market[0]?.liquidityUsd ?? null,
    volume24hUsd: market[0]?.volume24hUsd ?? null,
    priceUsd: market[0]?.priceUsd ?? null,
    hasSymbol: Boolean(meta[0]?.symbol ?? token.symbol),
    hasName: Boolean(meta[0]?.name ?? token.name),
    hasDecimals: (meta[0]?.decimals ?? token.decimals) != null,
    risk: riskRes.risk,
    marketCapUsd: market[0] ? (market[0].marketCapUsd ?? null) : undefined,
    pairCreatedAt: market[0] ? ((market[0].metadata?.pairCreatedAt as string | undefined) ?? null) : undefined,
    trades24h: market[0] ? (typeof buys === "number" && typeof sells === "number" ? { buys, sells } : null) : undefined,
    // Distinct, non-excluded buyer wallets; null until early buyers have been extracted for this token.
    uniqueBuyers: observedBuyers > 0 ? buyerCounts.ranked : null,
  }, settings);
  if (riskRes.error) result.reasons.push(`Risk provider error: ${riskRes.error}`);
  await qualifications.record(tokenId, result, new Date().toISOString());
  return result;
}

/** Computed result + active manual override, resolved. Unknown is never treated as safe. */
export async function getEffectiveQualification(tokenId: string): Promise<EffectiveQualification> {
  const repo = await getTokenQualificationRepository();
  const [computed, override] = await Promise.all([repo.latest(tokenId), repo.latestOverride(tokenId)]);
  return effectiveQualification(computed, override);
}

export async function setTokenOverride(tokenId: string, input: { status: string; note: string }) {
  const parsed = tokenOverrideSchema.parse(input);
  const repo = await getTokenQualificationRepository();
  return repo.setOverride(tokenId, parsed.status, parsed.note, new Date().toISOString());
}

export async function clearTokenOverride(tokenId: string): Promise<boolean> {
  const repo = await getTokenQualificationRepository();
  return repo.revokeOverride(tokenId, new Date().toISOString());
}
