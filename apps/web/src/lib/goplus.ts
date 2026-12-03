import "server-only";
import { GOPLUS_CHAIN_ID, parseGoPlus, type EvmChain, type GoPlusReport } from "@smia/shared";
import { logger } from "./logger";
import { getConfig } from "./repository";

/** Keyless request to GoPlus. null = not asked, no answer, or no report for this token. */
export async function getGoPlus(chain: EvmChain, token: string): Promise<GoPlusReport | null> {
  if (getConfig().mode !== "live") return null;
  try {
    const res = await fetch(`https://api.gopluslabs.io/api/v1/token_security/${GOPLUS_CHAIN_ID[chain]}?contract_addresses=${encodeURIComponent(token)}`, { headers: { accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(8_000) });
    if (!res.ok) throw new Error(`GoPlus ${res.status}`);
    return parseGoPlus(await res.json(), token);
  } catch (e) {
    logger.warn("goplus unavailable", { chain, error: e instanceof Error ? e.message : "error" });
    return null;
  }
}
