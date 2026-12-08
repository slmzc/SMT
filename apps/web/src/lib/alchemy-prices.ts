import "server-only";
import { ALCHEMY_PRICE_NETWORK, leaseBudget, parseAlchemyPrices, utcDay, type EvmChain } from "@smia/shared";
import { getRepository } from "./repository";
import { getRuntimeConfig } from "./runtime-settings";

/** One request (25 tokens at most), counted in the chain's daily budget. The URL carries the key: never put it in an error. */
export async function alchemyPrices(chain: EvmChain, addresses: readonly string[]): Promise<Map<string, number>> {
  const cfg = await getRuntimeConfig();
  const key = cfg.alchemyKeys[chain];
  const network = ALCHEMY_PRICE_NETWORK[chain];
  if (cfg.mode !== "live" || !key || !network || !addresses.length) return new Map();
  const repo = await getRepository();
  const day = utcDay(new Date());
  const lease = await leaseBudget(repo, { provider: `alchemy:${chain}`, day, calls: 1, dailyCap: cfg.dailyApiCap });
  try {
    if (lease.granted < 1) return new Map();
    await lease.wallets(repo).addProviderUsage(`alchemy:${chain}`, day, 1);
    const res = await fetch(`https://api.g.alchemy.com/prices/v1/${encodeURIComponent(key)}/tokens/by-address`, {
      method: "POST", headers: { "content-type": "application/json" }, cache: "no-store", signal: AbortSignal.timeout(5_000),
      body: JSON.stringify({ addresses: addresses.slice(0, 25).map((address) => ({ network, address })) }),
    });
    if (!res.ok) throw new Error(`Alchemy prices ${res.status}`);
    return parseAlchemyPrices(await res.json());
  } finally {
    await lease.release();
  }
}
