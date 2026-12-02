import { z } from "zod";

export const TOKEN_QUALIFICATION_VERSION = "token-qual-4";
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
  /**
   * 24h buy/sell transaction COUNTS from the market provider (sellability proxy). `undefined` = rule not applied (legacy);
   * `null` = attempted but unavailable -> unknown. These are transaction counts, not unique wallets.
   */
  trades24h?: { buys: number; sells: number } | null;
  /** Distinct buyer wallets observed for this token (from stored early-buyer observations). `null` = not extracted yet -> unknown when the rule is enabled. */
  uniqueBuyers?: number | null;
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
  /**
   * Sellability PROXY (not a simulation): with at least this many 24h buy transactions, zero sells = FAIL (classic honeypot signature),
   * and a sell/buy ratio below `minSellToBuyRatio` = needs review. Fewer buys than this = too little activity to judge (unknown).
   */
  sellCheckMinBuys: 20,
  minSellToBuyRatio: 0.05,
  /** Minimum distinct buyer wallets. 0 disables the rule (buyers are only known after extraction, so it is opt-in). */
  minUniqueBuyers: 0,
  /** Volume quality: 24h volume / liquidity above this = needs review (thin or churned liquidity). 0 disables the rule. */
  maxVolumeToLiquidityRatio: 0,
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
  sellCheckMinBuys: z.coerce.number().int().min(1),
  minSellToBuyRatio: z.coerce.number().min(0).max(10),
  minUniqueBuyers: z.coerce.number().int().min(0),
  maxVolumeToLiquidityRatio: z.coerce.number().min(0),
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
  if (input.trades24h !== undefined) addSellabilityCheck(input.trades24h, s, checks, reasons);
  if (s.minUniqueBuyers > 0 && input.uniqueBuyers !== undefined) addUniqueBuyersCheck(input.uniqueBuyers, s, checks, reasons);
  if (s.maxVolumeToLiquidityRatio > 0 && liquidity !== null && volume !== null && liquidity > 0) addVolumeQualityCheck(volume / liquidity, s, checks, reasons);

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

function addSellabilityCheck(t: { buys: number; sells: number } | null, s: Settings, checks: TokenQualificationCheck[], reasons: string[]) {
  const id = "sellability";
  const label = "Sellability proxy (observed sells, not a simulation)";
  const threshold = `>= ${s.sellCheckMinBuys} buys needed to judge; sells/buys >= ${s.minSellToBuyRatio}`;
  if (t === null || !Number.isFinite(t.buys) || !Number.isFinite(t.sells)) {
    checks.push({ id, label, status: "unknown", observed: "not available", threshold });
    reasons.push("Buy/sell counts are missing; sellability could not be judged");
    return;
  }
  const observed = `${t.buys} buys / ${t.sells} sells (24h transaction counts)`;
  if (t.buys < s.sellCheckMinBuys) {
    checks.push({ id, label, status: "unknown", observed, threshold });
    reasons.push(`Only ${t.buys} buys in 24h; too little activity to judge sellability`);
  } else if (t.sells === 0) {
    checks.push({ id, label, status: "fail", observed, threshold });
    reasons.push(`${t.buys} buys but no sells in 24h: possible honeypot or sell restriction`);
  } else if (t.sells / t.buys < s.minSellToBuyRatio) {
    checks.push({ id, label, status: "unknown", observed, threshold });
    reasons.push(`Very few sells relative to buys (${t.sells}/${t.buys}); needs review`);
  } else {
    checks.push({ id, label, status: "pass", observed, threshold });
  }
}

function addUniqueBuyersCheck(n: number | null, s: Settings, checks: TokenQualificationCheck[], reasons: string[]) {
  const id = "unique_buyers";
  const label = "Unique buyers";
  const threshold = `>= ${s.minUniqueBuyers} distinct wallets`;
  if (n === null) {
    checks.push({ id, label, status: "unknown", observed: "not extracted yet", threshold });
    reasons.push("Unique buyers are unknown until early buyers are extracted");
  } else if (n < s.minUniqueBuyers) {
    checks.push({ id, label, status: "unknown", observed: `${n} wallets`, threshold });
    reasons.push(`Only ${n} distinct buyers observed`);
  } else {
    checks.push({ id, label, status: "pass", observed: `${n} wallets`, threshold });
  }
}

function addVolumeQualityCheck(ratio: number, s: Settings, checks: TokenQualificationCheck[], reasons: string[]) {
  const r = Math.round(ratio * 10) / 10;
  const threshold = `24h volume / liquidity <= ${s.maxVolumeToLiquidityRatio}`;
  if (ratio > s.maxVolumeToLiquidityRatio) {
    checks.push({ id: "volume_quality", label: "Volume quality", status: "unknown", observed: `${r}x liquidity`, threshold });
    reasons.push(`24h volume is ${r}x liquidity; possible churn or thin liquidity`);
  } else {
    checks.push({ id: "volume_quality", label: "Volume quality", status: "pass", observed: `${r}x liquidity`, threshold });
  }
}

// ---- Settings validation (UI + storage) --------------------------------------------------------------

export type TokenQualificationSettings = { [K in keyof typeof tokenQualificationDefaults]: (typeof tokenQualificationDefaults)[K] extends boolean ? boolean : number };
export type TokenQualificationSettingsPatch = Partial<TokenQualificationSettings>;

/** Rejects contradictory combinations so a saved setting can never make the screen meaningless. Returns per-field messages. */
export function validateTokenQualificationSettings(raw: Record<string, unknown>): { ok: true; values: TokenQualificationSettings } | { ok: false; errors: Partial<Record<keyof TokenQualificationSettings, string>> } {
  const parsed = settingsSchema.safeParse({ ...tokenQualificationDefaults, ...raw });
  if (!parsed.success) {
    const errors: Partial<Record<keyof TokenQualificationSettings, string>> = {};
    for (const i of parsed.error.issues) errors[i.path[0] as keyof TokenQualificationSettings] ??= i.message;
    return { ok: false, errors };
  }
  const v = parsed.data;
  const errors: Partial<Record<keyof TokenQualificationSettings, string>> = {};
  if (v.failLiquidityUsd > v.minLiquidityUsd) errors.failLiquidityUsd = "Must not exceed the minimum liquidity.";
  if (v.warnTop1HolderPct > 100 || v.warnTop10HolderPct > v.failTop10HolderPct) errors.warnTop10HolderPct = "Must not exceed the top-10 fail share.";
  if (v.maxMarketCapUsd > 0 && v.maxMarketCapUsd < v.minMarketCapUsd) errors.maxMarketCapUsd = "Must be 0 (no max) or at least the minimum.";
  if (v.priorityLiquidityUsd < v.minLiquidityUsd) errors.priorityLiquidityUsd = "Priority liquidity must be at least the minimum liquidity.";
  if (v.priorityVolume24hUsd < v.minVolume24hUsd) errors.priorityVolume24hUsd = "Priority volume must be at least the minimum volume.";
  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, values: v as unknown as TokenQualificationSettings };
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

/** Queue processing order from a tier (higher = claimed first). Ordering only; never a quality score. */
export function queuePriorityForTier(tier: TokenTier): number {
  return tier === "priority" ? 2 : tier === "investigate" ? 1 : 0;
}
