import "server-only";
import { isValidAddress, riskWarnings } from "@smia/shared";
import { logger } from "./logger";
import { leaseHelius } from "./provider-budget";
import { getRepository } from "./repository";
import { getRuntimeConfig } from "./runtime-settings";
import { SolanaTokenRiskProvider } from "./token-risk";

export interface RiskView { warnings: string[]; checked: boolean }

const TTL_MS = 30 * 60_000;
const cache = new Map<string, { at: number; value: RiskView }>();
const UNCHECKED: RiskView = { warnings: [], checked: false };

/** On-chain warnings for a few tokens, 2 budgeted calls each, kept for 30 minutes. "checked: false" means nothing is known. */
export async function getRiskViews(mints: readonly string[], limit = 6): Promise<Map<string, RiskView>> {
  const out = new Map<string, RiskView>();
  const cfg = await getRuntimeConfig();
  const wanted = [...new Set(mints)].filter((m) => isValidAddress("solana", m)).slice(0, limit);
  for (const mint of wanted) {
    const hit = cache.get(mint);
    if (cfg.mode === "demo") {
      out.set(mint, { checked: true, warnings: riskWarnings({ mintAuthority: "revoked", freezeAuthority: "revoked", top10HolderPct: 62 }) });
      continue;
    }
    if (hit && Date.now() - hit.at < TTL_MS) {
      out.set(mint, hit.value);
      continue;
    }
    let value = UNCHECKED;
    try {
      let allowed = true;
      if (cfg.heliusKey) {
        const lease = await leaseHelius(2, "tick");
        try {
          allowed = lease.granted >= 2;
          if (allowed) await lease.wallets(await getRepository()).addProviderUsage("helius", new Date().toISOString().slice(0, 10), 2);
        } finally {
          await lease.release();
        }
      }
      if (allowed) {
        const r = await new SolanaTokenRiskProvider(cfg.heliusKey).fetchRisk("solana", mint);
        if (r && (r.mintAuthority !== "unknown" || r.top10HolderPct !== null)) {
          value = { checked: true, warnings: riskWarnings(r) };
          if (cache.size > 1000) cache.clear();
          cache.set(mint, { at: Date.now(), value });
        }
      }
    } catch (e) {
      logger.warn("token risk unavailable", { error: e instanceof Error ? e.name : "error" });
    }
    out.set(mint, value);
  }
  return out;
}
