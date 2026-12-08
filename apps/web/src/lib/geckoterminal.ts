import "server-only";
import { GECKO_NETWORK, parseGeckoPools, parseGeckoTokenWithPools, parseGeckoTokens, type Chain, type GeckoToken, type PoolSnapshot } from "@smia/shared";

const BASE = "https://api.geckoterminal.com/api/v2";
/** The keyless limit is documented differently in different places (about 5 to 30 a minute); this stays near the low end. */
const PER_MINUTE = 8;
export const GECKO_BATCH = 30;

let sent: number[] = [];
let pausedUntil = 0;

/** null = the token is not listed. Throws when GeckoTerminal was not asked or did not answer. */
async function ask(path: string): Promise<unknown | null> {
  const now = Date.now();
  sent = sent.filter((t) => now - t < 60_000);
  if (now < pausedUntil || sent.length >= PER_MINUTE) throw new Error("GeckoTerminal request limit reached");
  sent.push(now);
  const res = await fetch(`${BASE}${path}`, { headers: { accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(5_000) });
  if (res.status === 404) return null;
  if (res.status === 429) pausedUntil = now + 60_000;
  if (!res.ok) throw new Error(`GeckoTerminal ${res.status}`);
  return res.json();
}

/** Up to 30 tokens in one request. */
export async function geckoTokens(chain: Chain, addresses: readonly string[]): Promise<Map<string, GeckoToken>> {
  const network = GECKO_NETWORK[chain];
  if (!network) return new Map();
  const list = addresses.slice(0, GECKO_BATCH);
  const body = await ask(`/networks/${network}/tokens/multi/${list.map(encodeURIComponent).join(",")}`);
  return parseGeckoTokens(chain, body, list);
}

export async function geckoTokenWithPool(chain: Chain, address: string) {
  const network = GECKO_NETWORK[chain];
  if (!network) return null;
  const body = await ask(`/networks/${network}/tokens/${encodeURIComponent(address)}?include=top_pools`);
  return body === null ? null : parseGeckoTokenWithPools(body);
}

/** The public trending (last 5 minutes) or newest pools of one network. One request. */
export async function geckoPools(chain: Chain, list: "trending" | "new"): Promise<PoolSnapshot[]> {
  const network = GECKO_NETWORK[chain];
  if (!network) return [];
  const query = list === "trending" ? "trending_pools?include=base_token&duration=5m" : "new_pools?include=base_token";
  return parseGeckoPools(chain, await ask(`/networks/${network}/${query}`));
}
