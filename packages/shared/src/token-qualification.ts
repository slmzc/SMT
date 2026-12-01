import { z } from "zod";

export const TOKEN_QUALIFICATION_VERSION = "token-qual-3";
export const TOKEN_QUALIFICATION_STATUSES = ["pass", "fail", "unknown"] as const;
export type TokenQualificationStatus = (typeof TOKEN_QUALIFICATION_STATUSES)[number];

export interface TokenQualificationInput {
  liquidityUsd?: number | null;
  volume24hUsd?: number | null;
  priceUsd?: number | null;
  hasSymbol?: boolean;
  hasName?: boolean;
  hasDecimals?: boolean;
  /**
   * On-chain risk evidence (SMR-M4). `undefined` = the risk lookup was not attempted (legacy callers; no risk checks are added).
   * An attempted lookup with missing fields yields `unknown` checks, never a silent pass.
   */
  risk?: TokenRiskEvidence;
  /** Market cap in USD. `undefined` = rule not applied (legacy); `null` = attempted but unavailable -> unknown. */
  marketCapUsd?: number | null;
  /** ISO creation time of the best pair (proxy for token age). Same undefined/null semantics as marketCapUsd. */
  pairCreatedAt?: string | null;
  /** Clock for age checks (tests). */
  now?: Date;
}

export type AuthorityState = "revoked" | "active" | "unknown";

export interface TokenRiskEvidence {
  mintAuthority: AuthorityState;
  freezeAuthority: AuthorityState;
  /** Share of total supply held by the single largest token account, 0-100, or null if not observed. */
  top1HolderPct: number | null;
  /** Share of total supply held by the 10 largest token accounts, 0-100, or null if not observed. */
  top10HolderPct: number | null;
}

export interface TokenQualificationCheck {
  id: string;
  label: string;
  status: TokenQualificationStatus;
  observed: string;
  threshold: string;
}

export interface TokenQualificationResult {
  version: string;
  status: TokenQualificationStatus;
  checks: TokenQualificationCheck[];
  reasons: string[];
}

export const tokenQualificationDefaults = {
  minLiquidityUsd: 5000,
  failLiquidityUsd: 1000,
  minVolume24hUsd: 1000,
  /** Active mint authority = supply can be inflated. Fails by default; a reviewer can override with an audit note. */
  failOnActiveMintAuthority: true,
  /** Active freeze authority = holder accounts can be frozen. Fails by default; overridable. */
  failOnActiveFreezeAuthority: true,
  /** Above these shares the token needs review (`unknown`). Largest accounts may be pools/exchanges, so this never auto-fails below `failTop10HolderPct`. */
  warnTop1HolderPct: 50,
  warnTop10HolderPct: 80,
  failTop10HolderPct: 98,
  /** Outside the market-cap range = needs review (`unknown`). A max of 0 disables the upper bound. */
  minMarketCapUsd: 10000,
  maxMarketCapUsd: 0,
  /** Pair younger than this is too new to judge (`unknown`); older than the max (0 = disabled) is outside the target window. */
  minPairAgeHours: 1,
  maxPairAgeDays: 0,
  /** Tier thresholds: a PASS token is "priority" at or above both. */
  priorityLiquidityUsd: 50000,
  priorityVolume24hUsd: 25000,
} as const;

const settingsSchema = z.object({
  minLiquidityUsd: z.coerce.number().min(0),
  failLiquidityUsd: z.coerce.number().min(0),
  minVolume24hUsd: z.coerce.number().min(0),
  failOnActiveMintAuthority: z.coerce.boolean(),
  failOnActiveFreezeAuthority: z.coerce.boolean(),
  warnTop1HolderPct: z.coerce.number().min(0).max(100),
  warnTop10HolderPct: z.coerce.number().min(0).max(100),
  failTop10HolderPct: z.coerce.number().min(0).max(100),
  minMarketCapUsd: z.coerce.number().min(0),
  maxMarketCapUsd: z.coerce.number().min(0),
  minPairAgeHours: z.coerce.number().min(0),
  maxPairAgeDays: z.coerce.number().min(0),
  priorityLiquidityUsd: z.coerce.number().min(0),
  priorityVolume24hUsd: z.coerce.number().min(0),
});

/**
 * Preliminary token screen. `pass` means the available evidence cleared every gate;
 * `unknown` means evidence is missing; it never means the token is safe or promising.
 */
export function evaluateTokenQualification(
  input: TokenQualificationInput,
  rawSettings: Partial<{ [K in keyof typeof tokenQualificationDefaults]: number | boolean }> = {},
): TokenQualificationResult {
  const s = settingsSchema.parse({ ...tokenQualificationDefaults, ...rawSettings });
  const checks: TokenQualificationCheck[] = [];
  const reasons: string[] = [];
  const liquidity = input.liquidityUsd ?? null;
  const volume = input.volume24hUsd ?? null;

  if (liquidity === null) {
    checks.push({ id: "liquidity", label: "Minimum liquidity", status: "unknown", observed: "not available", threshold: `>= ${s.minLiquidityUsd} USD` });
    reasons.push("Liquidity evidence is missing");
  } else if (liquidity < s.failLiquidityUsd) {
    checks.push({ id: "liquidity", label: "Minimum liquidity", status: "fail", observed: `${liquidity} USD`, threshold: `>= ${s.failLiquidityUsd} USD` });
    reasons.push(`Liquidity ${liquidity} USD is below the fail threshold`);
  } else if (liquidity < s.minLiquidityUsd) {
    checks.push({ id: "liquidity", label: "Minimum liquidity", status: "unknown", observed: `${liquidity} USD`, threshold: `>= ${s.minLiquidityUsd} USD` });
    reasons.push(`Liquidity ${liquidity} USD is below the preferred threshold`);
  } else {
    checks.push({ id: "liquidity", label: "Minimum liquidity", status: "pass", observed: `${liquidity} USD`, threshold: `>= ${s.minLiquidityUsd} USD` });
  }

  if (volume === null) {
    checks.push({ id: "volume", label: "24h trading volume", status: "unknown", observed: "not available", threshold: `>= ${s.minVolume24hUsd} USD` });
    reasons.push("24h volume evidence is missing");
  } else if (volume < s.minVolume24hUsd) {
    checks.push({ id: "volume", label: "24h trading volume", status: "unknown", observed: `${volume} USD`, threshold: `>= ${s.minVolume24hUsd} USD` });
    reasons.push(`24h volume ${volume} USD is below the preferred threshold`);
  } else {
    checks.push({ id: "volume", label: "24h trading volume", status: "pass", observed: `${volume} USD`, threshold: `>= ${s.minVolume24hUsd} USD` });
  }

  const metadataChecks: Array<[string, string, boolean | undefined]> = [
    ["symbol", "Token symbol", input.hasSymbol],
    ["name", "Token name", input.hasName],
    ["decimals", "Token decimals", input.hasDecimals],
  ];
  for (const [id, label, present] of metadataChecks) {
    checks.push({
      id,
      label,
      status: present ? "pass" : "unknown",
      observed: present ? "available" : "not available",
      threshold: "available",
    });
    if (!present) reasons.push(`${label} is missing`);
  }

  if (input.risk) addRiskChecks(input.risk, s, checks, reasons);
  if (input.marketCapUsd !== undefined) addMarketCapCheck(input.marketCapUsd, s, checks, reasons);
  if (input.pairCreatedAt !== undefined) addAgeCheck(input.pairCreatedAt, input.now ?? new Date(), s, checks, reasons);

  const status: TokenQualificationStatus = checks.some((c) => c.status === "fail")
    ? "fail"
    : checks.every((c) => c.status === "pass")
      ? "pass"
      : "unknown";
  return { version: TOKEN_QUALIFICATION_VERSION, status, checks, reasons };
}

type Settings = z.infer<typeof settingsSchema>;

function authorityCheck(id: string, label: string, state: AuthorityState, failIfActive: boolean, checks: TokenQualificationCheck[], reasons: string[]) {
  if (state === "revoked") checks.push({ id, label, status: "pass", observed: "revoked (none)", threshold: "revoked" });
  else if (state === "active") {
    checks.push({ id, label, status: failIfActive ? "fail" : "unknown", observed: "active authority present", threshold: "revoked" });
    reasons.push(`${label} is still active`);
  } else {
    checks.push({ id, label, status: "unknown", observed: "not available", threshold: "revoked" });
    reasons.push(`${label} could not be read`);
  }
}

function addRiskChecks(r: TokenRiskEvidence, s: Settings, checks: TokenQualificationCheck[], reasons: string[]) {
  authorityCheck("mint_authority", "Mint authority", r.mintAuthority, s.failOnActiveMintAuthority, checks, reasons);
  authorityCheck("freeze_authority", "Freeze authority", r.freezeAuthority, s.failOnActiveFreezeAuthority, checks, reasons);

  if (r.top1HolderPct === null || r.top10HolderPct === null) {
    checks.push({ id: "holder_concentration", label: "Holder concentration", status: "unknown", observed: "not available", threshold: `top-10 <= ${s.warnTop10HolderPct}%` });
    reasons.push("Holder concentration could not be read");
  } else {
    const t1 = Math.round(r.top1HolderPct * 10) / 10;
    const t10 = Math.round(r.top10HolderPct * 10) / 10;
    const observed = `top-1 ${t1}%, top-10 ${t10}% (token accounts; may include pools/exchanges)`;
    const threshold = `top-1 <= ${s.warnTop1HolderPct}%, top-10 <= ${s.warnTop10HolderPct}%`;
    if (t10 >= s.failTop10HolderPct) {
      checks.push({ id: "holder_concentration", label: "Holder concentration", status: "fail", observed, threshold });
      reasons.push(`Top-10 token accounts hold ${t10}% of supply`);
    } else if (t1 > s.warnTop1HolderPct || t10 > s.warnTop10HolderPct) {
      checks.push({ id: "holder_concentration", label: "Holder concentration", status: "unknown", observed, threshold });
      reasons.push(`Supply is concentrated (${observed}); needs review`);
    } else {
      checks.push({ id: "holder_concentration", label: "Holder concentration", status: "pass", observed, threshold });
    }
  }
}

function addMarketCapCheck(cap: number | null, s: Settings, checks: TokenQualificationCheck[], reasons: string[]) {
  const threshold = `${s.minMarketCapUsd} - ${s.maxMarketCapUsd > 0 ? s.maxMarketCapUsd : "no max"} USD`;
  if (cap === null) {
    checks.push({ id: "market_cap", label: "Market cap range", status: "unknown", observed: "not available", threshold });
    reasons.push("Market cap evidence is missing");
  } else if (cap < s.minMarketCapUsd || (s.maxMarketCapUsd > 0 && cap > s.maxMarketCapUsd)) {
    checks.push({ id: "market_cap", label: "Market cap range", status: "unknown", observed: `${Math.round(cap)} USD`, threshold });
    reasons.push(`Market cap ${Math.round(cap)} USD is outside the configured range`);
  } else {
    checks.push({ id: "market_cap", label: "Market cap range", status: "pass", observed: `${Math.round(cap)} USD`, threshold });
  }
}

function addAgeCheck(created: string | null, now: Date, s: Settings, checks: TokenQualificationCheck[], reasons: string[]) {
  const label = "Best-pair age (proxy for token age)";
  const threshold = `>= ${s.minPairAgeHours}h${s.maxPairAgeDays > 0 ? `, <= ${s.maxPairAgeDays}d` : ""}`;
  const t = created ? Date.parse(created) : NaN;
  if (Number.isNaN(t)) {
    checks.push({ id: "token_age", label, status: "unknown", observed: "not available", threshold });
    reasons.push("Token/pair age is missing");
    return;
  }
  const hours = (now.getTime() - t) / 3_600_000;
  const observed = hours < 48 ? `${Math.max(0, Math.round(hours * 10) / 10)}h` : `${Math.round(hours / 24)}d`;
  if (hours < s.minPairAgeHours) {
    checks.push({ id: "token_age", label, status: "unknown", observed, threshold });
    reasons.push(`Pair is only ${observed} old; too new to judge`);
  } else if (s.maxPairAgeDays > 0 && hours / 24 > s.maxPairAgeDays) {
    checks.push({ id: "token_age", label, status: "unknown", observed, threshold });
    reasons.push(`Pair age ${observed} is outside the target window`);
  } else {
    checks.push({ id: "token_age", label, status: "pass", observed, threshold });
  }
}

// ---- Tiers ---------------------------------------------------------------------------------------

export const TOKEN_TIERS = ["reject", "review", "investigate", "priority"] as const;
export type TokenTier = (typeof TOKEN_TIERS)[number];

/**
 * reject = effective FAIL; review = UNKNOWN (evidence missing, never treated as safe);
 * investigate = PASS; priority = PASS with liquidity and 24h volume at/above the priority thresholds.
 * A tier is a queue-ordering hint, not a score or recommendation.
 */
export function deriveTokenTier(
  status: TokenQualificationStatus,
  market: { liquidityUsd?: number | null; volume24hUsd?: number | null },
  rawSettings: Partial<{ [K in keyof typeof tokenQualificationDefaults]: number | boolean }> = {},
): TokenTier {
  if (status === "fail") return "reject";
  if (status === "unknown") return "review";
  const s = settingsSchema.parse({ ...tokenQualificationDefaults, ...rawSettings });
  return (market.liquidityUsd ?? 0) >= s.priorityLiquidityUsd && (market.volume24hUsd ?? 0) >= s.priorityVolume24hUsd ? "priority" : "investigate";
}

// ---- Manual override (audit-noted) -------------------------------------------------------------

export const OVERRIDE_NOTE_MIN_LENGTH = 10;
export const OVERRIDE_STATUSES = ["pass", "fail"] as const;
export type TokenOverrideStatus = (typeof OVERRIDE_STATUSES)[number];

export const tokenOverrideSchema = z.object({
  status: z.enum(OVERRIDE_STATUSES),
  note: z.string().trim().min(OVERRIDE_NOTE_MIN_LENGTH, `An audit note of at least ${OVERRIDE_NOTE_MIN_LENGTH} characters is required`).max(1000),
});

export interface StoredTokenOverride {
  id: string;
  tokenId: string;
  status: TokenOverrideStatus;
  note: string;
  /** What the automatic evaluation said when the override was made, for the audit trail. */
  computedStatus: TokenQualificationStatus | null;
  createdAt: string;
  /** Set when a reviewer clears the override; a revoked override no longer applies. */
  revokedAt: string | null;
}

export interface EffectiveQualification {
  status: TokenQualificationStatus;
  source: "computed" | "override";
  computedStatus: TokenQualificationStatus | null;
  override: StoredTokenOverride | null;
}

/** Override wins while active; the computed result is always kept alongside it. */
export function effectiveQualification(
  computed: { status: TokenQualificationStatus } | null,
  override: StoredTokenOverride | null,
): EffectiveQualification {
  const active = override && !override.revokedAt ? override : null;
  if (active) return { status: active.status, source: "override", computedStatus: computed?.status ?? null, override: active };
  return { status: computed?.status ?? "unknown", source: "computed", computedStatus: computed?.status ?? null, override: null };
}
