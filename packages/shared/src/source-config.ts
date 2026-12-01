import { z } from "zod";

/** Registered discovery source kinds (rows of `discovery_sources` are seeded from these in M4.3). */
export const DISCOVERY_SOURCE_KINDS = [
  "seed",
  "monitored-counterparties",
  "funders",
  "cluster-members",
  "early-buyers",
  "launch-participants",
  "top-traders",
  "large-holders",
  "recurrence",
] as const;
export type DiscoverySourceKind = (typeof DISCOVERY_SOURCE_KINDS)[number];

/** Global defaults from the M4 plan (section 6). All are configurable; HARD_MAX values are enforced in code. */
export const DISCOVERY_DEFAULTS = {
  candidateCap: 200,
  maxCandidatesPerRunPerSource: 50,
  automationShare: 70,
  candidateMaxPages: 2,
  earlyBuyersK: 30,
  launchWindowMinutes: 60,
  topTradersN: 20,
  holdersN: 20,
  rejectedCooldownDays: 30,
  maxSeedAddresses: 200,
} as const;

export const DISCOVERY_HARD_MAX = {
  candidateCap: 1000,
  maxCandidatesPerRun: 200,
  maxApiCallsPerRun: 50,
  earlyBuyersK: 100,
  launchWindowMinutes: 1440,
  topTradersN: 100,
  holdersN: 100,
  minIntervalMinutes: 10080, // 7 days
  maxSeedAddresses: 200,
} as const;

const MIN_INTERVAL_FLOOR_MINUTES = 5;

interface KindLimits {
  /** Default re-scan interval in minutes. */
  intervalMinutes: number;
  /** Default and hard maximum for provider API calls in one run. Zero = this source never calls a provider. */
  apiCallsDefault: number;
  apiCallsMax: number;
}

/** Per-source defaults (plan section 6): token scan 10 calls / 6h, holders 5 / 24h, internal sources 0 calls / 1h. */
export const SOURCE_KIND_LIMITS: Readonly<Record<DiscoverySourceKind, KindLimits>> = {
  seed: { intervalMinutes: 60, apiCallsDefault: 0, apiCallsMax: 0 },
  "monitored-counterparties": { intervalMinutes: 60, apiCallsDefault: 0, apiCallsMax: 0 },
  funders: { intervalMinutes: 60, apiCallsDefault: 0, apiCallsMax: 0 },
  "cluster-members": { intervalMinutes: 60, apiCallsDefault: 0, apiCallsMax: 0 },
  recurrence: { intervalMinutes: 60, apiCallsDefault: 0, apiCallsMax: 0 },
  "early-buyers": { intervalMinutes: 360, apiCallsDefault: 10, apiCallsMax: DISCOVERY_HARD_MAX.maxApiCallsPerRun },
  "launch-participants": { intervalMinutes: 360, apiCallsDefault: 10, apiCallsMax: DISCOVERY_HARD_MAX.maxApiCallsPerRun },
  "top-traders": { intervalMinutes: 360, apiCallsDefault: 10, apiCallsMax: DISCOVERY_HARD_MAX.maxApiCallsPerRun },
  "large-holders": { intervalMinutes: 1440, apiCallsDefault: 5, apiCallsMax: 20 },
};

/** Shape stored in `discovery_sources.config`. Strict: unknown keys are rejected. Every field optional; defaults are applied per source kind. */
export const sourceConfigSchema = z
  .object({
    minIntervalMinutes: z.number().int().min(MIN_INTERVAL_FLOOR_MINUTES).max(DISCOVERY_HARD_MAX.minIntervalMinutes),
    maxCandidatesPerRun: z.number().int().min(1).max(DISCOVERY_HARD_MAX.maxCandidatesPerRun),
    maxApiCallsPerRun: z.number().int().min(0).max(DISCOVERY_HARD_MAX.maxApiCallsPerRun),
    earlyBuyersK: z.number().int().min(1).max(DISCOVERY_HARD_MAX.earlyBuyersK),
    launchWindowMinutes: z.number().int().min(1).max(DISCOVERY_HARD_MAX.launchWindowMinutes),
    topTradersN: z.number().int().min(1).max(DISCOVERY_HARD_MAX.topTradersN),
    holdersN: z.number().int().min(1).max(DISCOVERY_HARD_MAX.holdersN),
    minEvidenceCount: z.number().int().min(1).max(100),
    minConfidence: z.number().min(0).max(1),
    /** D7: inference edges (shared_counterparty / shared_token) are not a discovery source unless explicitly enabled. */
    includeInference: z.boolean(),
  })
  .partial()
  .strict();

export type SourceConfigInput = z.infer<typeof sourceConfigSchema>;

export interface ResolvedSourceConfig {
  minIntervalMinutes: number;
  maxCandidatesPerRun: number;
  maxApiCallsPerRun: number;
  earlyBuyersK: number;
  launchWindowMinutes: number;
  topTradersN: number;
  holdersN: number;
  minEvidenceCount: number;
  minConfidence: number;
  includeInference: boolean;
}

export class SourceConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SourceConfigError";
  }
}

/** Validate + fill defaults for one source kind. Throws SourceConfigError (names the field, never echoes secrets) on invalid input. */
export function resolveSourceConfig(kind: DiscoverySourceKind, raw: unknown = {}): ResolvedSourceConfig {
  const parsed = sourceConfigSchema.safeParse(raw ?? {});
  if (!parsed.success) {
    throw new SourceConfigError(`Invalid config for "${kind}": ${parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ")}`);
  }
  const limits = SOURCE_KIND_LIMITS[kind];
  const c = parsed.data;
  if (c.maxApiCallsPerRun !== undefined && c.maxApiCallsPerRun > limits.apiCallsMax) {
    throw new SourceConfigError(`Invalid config for "${kind}": maxApiCallsPerRun: at most ${limits.apiCallsMax} for this source`);
  }
  return {
    minIntervalMinutes: c.minIntervalMinutes ?? limits.intervalMinutes,
    maxCandidatesPerRun: c.maxCandidatesPerRun ?? DISCOVERY_DEFAULTS.maxCandidatesPerRunPerSource,
    maxApiCallsPerRun: c.maxApiCallsPerRun ?? limits.apiCallsDefault,
    earlyBuyersK: c.earlyBuyersK ?? DISCOVERY_DEFAULTS.earlyBuyersK,
    launchWindowMinutes: c.launchWindowMinutes ?? DISCOVERY_DEFAULTS.launchWindowMinutes,
    topTradersN: c.topTradersN ?? DISCOVERY_DEFAULTS.topTradersN,
    holdersN: c.holdersN ?? DISCOVERY_DEFAULTS.holdersN,
    minEvidenceCount: c.minEvidenceCount ?? 3,
    minConfidence: c.minConfidence ?? 0.4,
    includeInference: c.includeInference ?? false,
  };
}
