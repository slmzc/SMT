import "server-only";
import {
  ProviderError, parsePrimaryResponse, parseResolveResponse, saveWalletName, syntheticAddress,
  type NameServiceProvider, type ParsedDomain,
} from "@smia/shared";
import { logger } from "./logger";
import { getConfig, getRepository } from "./repository";

const TIMEOUT_MS = 4_000;

/** SNS REST proxy. The project calls it experimental. NOT verified against the live service (fixture-tested). */
export class SnsProxyProvider implements NameServiceProvider {
  readonly id = "sns-proxy";
  constructor(private readonly base: string, private readonly fetchImpl: typeof fetch = fetch) {}

  private async get(path: string): Promise<unknown> {
    const res = await this.fetchImpl(`${this.base.replace(/\/+$/, "")}${path}`, { headers: { accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS) });
    // "No such name" is answered with a 4xx and a JSON body; only a broken service is an error.
    if (res.status >= 500 || res.status === 429) throw new ProviderError(`Name service failed (${res.status})`, res.status);
    return res.json().catch(() => {
      throw new ProviderError(`Name service gave no readable answer (${res.status})`, res.status);
    });
  }
  async resolve(domain: string) {
    return parseResolveResponse(await this.get(`/resolve/${encodeURIComponent(domain)}`));
  }
  async primaryDomain(owner: string) {
    return parsePrimaryResponse(await this.get(`/primary-domain/${encodeURIComponent(owner)}`));
  }
}

/** Demo names are invented: `buyerN.sns` is demo buyer N, any other demo name maps to a made-up address. */
const demo: NameServiceProvider = {
  id: "synthetic",
  async resolve(domain) {
    const label = domain.replace(/\.sns$/, "");
    const n = /^buyer(\d{1,2})$/.exec(label)?.[1];
    return syntheticAddress(n !== undefined ? `buyer-${n}` : `name-${label}`);
  },
  async primaryDomain(owner) {
    const i = Array.from({ length: 12 }, (_, n) => syntheticAddress(`buyer-${n}`)).indexOf(owner);
    return i >= 0 && i % 3 === 0 ? `buyer${i}.sns` : null;
  },
};

export function nameService(): NameServiceProvider | null {
  const cfg = getConfig();
  if (cfg.mode === "demo") return demo;
  return cfg.snsProxyUrl === "none" ? null : new SnsProxyProvider(cfg.snsProxyUrl);
}

export type DomainLookup = { ok: true; address: string; domain: string } | { ok: false; message: string };

export async function lookupDomain(parsed: ParsedDomain): Promise<DomainLookup> {
  const service = nameService();
  if (!service) return { ok: false, message: "Name lookup is turned off (SNS_PROXY_URL=none). Paste the wallet address instead." };
  try {
    const address = await service.resolve(parsed.lookup);
    return address
      ? { ok: true, address, domain: parsed.lookup }
      : { ok: false, message: `${parsed.lookup} has no owner according to the name service.` };
  } catch (e) {
    logger.warn("domain lookup failed", { error: e instanceof Error ? e.message : String(e) });
    return { ok: false, message: "The name service did not answer. Try again, or paste the wallet address." };
  }
}

/** What to tell a person about the name they typed. */
export function domainNotice(parsed: ParsedDomain): string {
  return [
    parsed.fromSol ? `The old .sol names became .sns, and .sol lookups are paused, so this is ${parsed.lookup}. Check the address before relying on it.` : "",
    parsed.unusual ? "This name has unusual characters that can imitate another name." : "",
  ].filter(Boolean).join(" ");
}

// Names rarely change; remember answers (including "none") for a few hours.
const seen = new Map<string, number>();
const AGAIN_AFTER_MS = 6 * 3_600_000;

/**
 * Looks up the wallet's own name and saves it. Best effort and quiet: a name is a convenience, never a reason to fail.
 * Returns the name that was newly recorded.
 */
export async function detectWalletName(address: string): Promise<string | null> {
  const service = nameService();
  if (!service || Date.now() - (seen.get(address) ?? 0) < AGAIN_AFTER_MS) return null;
  try {
    const domain = await service.primaryDomain(address);
    if (seen.size > 5_000) seen.clear();
    seen.set(address, Date.now());
    return domain && (await saveWalletName(await getRepository(), address, domain)) ? domain : null;
  } catch (e) {
    logger.warn("wallet name lookup failed", { error: e instanceof Error ? e.message : String(e) });
    return null;
  }
}
