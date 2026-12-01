import "server-only";
import { discoverAndIngestTokens, type TokenDiscoveryResult } from "@smia/shared";
import { DexScreenerProvider } from "./dexscreener";
import { getConfig, getTokenRepository } from "./repository";

/** Runs automatic token discovery using the configured provider. Never creates wallet records. */
export async function runTokenDiscovery(): Promise<TokenDiscoveryResult> {
  const cfg = getConfig();
  const provider = cfg.mode === "live" && cfg.tokenDiscoveryProvider !== "none" ? new DexScreenerProvider() : null;
  return discoverAndIngestTokens(
    { tokens: await getTokenRepository(), provider },
    { limit: cfg.tokenDiscoveryLimit, actor: "system:token-discovery" },
  );
}
