import { z } from "zod";
import type { Chain } from "./types";
import { normalizeTokenAddress, type TokenIntakeRepository } from "./token-intake";

/** SMR-M2b: automatic token discovery. A discovered token is a research record, never a wallet. */
export interface RawDiscoveredToken {
  chain: Chain;
  address: string;
  symbol?: string;
  name?: string;
  decimals?: number;
  source: string;
  seenAt: string;
  metadata?: Record<string, unknown>;
}

export interface NewTokenDiscoveryProvider {
  readonly id: string;
  fetchLatestTokens(opts: { limit: number }): Promise<RawDiscoveredToken[]>;
}

export interface TokenDiscoveryDeps {
  tokens: TokenIntakeRepository;
  provider: NewTokenDiscoveryProvider | null;
}

export interface TokenDiscoveryOptions {
  limit?: number;
  actor?: string;
  now?: () => Date;
}

export interface TokenDiscoveryResult {
  provider: string | null;
  considered: number;
  created: number;
  updated: number;
  invalid: number;
  limited: boolean;
}

export const TOKEN_DISCOVERY_SOURCE = "auto-discovery";
export const TOKEN_DISCOVERY_REASON = "Discovered automatically from a supported token source";

export const tokenDiscoverySettingsSchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

/** Fetches latest tokens, validates each address and upserts them into the persistent token registry. */
export async function discoverAndIngestTokens(deps: TokenDiscoveryDeps, opts: TokenDiscoveryOptions = {}): Promise<TokenDiscoveryResult> {
  const limit = tokenDiscoverySettingsSchema.parse({ limit: opts.limit ?? 20 }).limit;
  const now = opts.now ?? (() => new Date());
  if (!deps.provider) return { provider: null, considered: 0, created: 0, updated: 0, invalid: 0, limited: false };
  const raws = await deps.provider.fetchLatestTokens({ limit: limit + 1 });
  let created = 0;
  let updated = 0;
  let invalid = 0;
  const considered = Math.min(raws.length, limit);
  for (const raw of raws.slice(0, limit)) {
    try {
      const address = normalizeTokenAddress(raw.chain, raw.address);
      const res = await deps.tokens.intakeToken({
        chain: raw.chain,
        address,
        symbol: raw.symbol,
        name: raw.name,
        decimals: raw.decimals,
        source: raw.source,
        reason: TOKEN_DISCOVERY_REASON,
        dedupeKey: `${raw.source}|${address}`,
        actor: opts.actor ?? "system:auto-discovery",
        metadata: raw.metadata ?? {},
        seenAt: raw.seenAt || now().toISOString(),
      });
      if (res.tokenCreated) created += 1;
      else updated += 1;
    } catch {
      invalid += 1;
    }
  }
  return { provider: deps.provider.id, considered, created, updated, invalid, limited: raws.length > limit };
}
