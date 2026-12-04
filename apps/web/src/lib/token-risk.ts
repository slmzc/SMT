import "server-only";
import { ProviderError, type AuthorityState, type OwnerProgram, type TokenRiskEvidence } from "@smia/shared";

const SYSTEM_PROGRAM = "11111111111111111111111111111111";

interface RpcOk<T> { result?: T; error?: { message?: string } }

/** Pure parsing helpers (exported for tests). */
export function parseMintAuthorities(account: unknown): { mintAuthority: AuthorityState; freezeAuthority: AuthorityState; supply: string | null } | null {
  const info = (account as { value?: { data?: { parsed?: { type?: string; info?: Record<string, unknown> } } } } | null)?.value?.data?.parsed;
  if (!info || info.type !== "mint" || !info.info) return null;
  const state = (v: unknown): AuthorityState => (v === null ? "revoked" : typeof v === "string" && v.length > 0 ? "active" : "unknown");
  return {
    mintAuthority: state(info.info.mintAuthority),
    freezeAuthority: state(info.info.freezeAuthority),
    supply: typeof info.info.supply === "string" ? info.info.supply : null,
  };
}

/** Top-1 / top-10 share of total supply from `getTokenLargestAccounts` raw amounts (strings; BigInt-safe). */
export function concentration(amounts: string[], supply: string | null): { top1: number | null; top10: number | null } {
  if (!supply || !/^\d+$/.test(supply) || BigInt(supply) === 0n) return { top1: null, top10: null };
  const sorted = amounts.filter((a) => /^\d+$/.test(a)).map((a) => BigInt(a)).sort((a, b) => (a < b ? 1 : a > b ? -1 : 0));
  if (sorted.length === 0) return { top1: null, top10: null };
  const total = BigInt(supply);
  const pct = (n: bigint) => Number((n * 10000n) / total) / 100;
  const sum10 = sorted.slice(0, 10).reduce((a, b) => a + b, 0n);
  return { top1: pct(sorted[0]!), top10: pct(sum10) };
}

/**
 * Solana mint risk evidence from standard RPC (getAccountInfo jsonParsed, getTokenLargestAccounts).
 * Observed on-chain fields only: this is NOT a honeypot, rug-pull or safety verdict. Errors never include the URL (API key).
 */
export class SolanaTokenRiskProvider {
  readonly id = "solana-rpc";
  constructor(private heliusKey?: string, private fetchImpl: typeof fetch = fetch) {}

  private async rpc<T>(method: string, params: unknown): Promise<T | null> {
    const url = this.heliusKey ? `https://mainnet.helius-rpc.com/?api-key=${encodeURIComponent(this.heliusKey)}` : "https://api.mainnet-beta.solana.com";
    const res = await this.fetchImpl(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: "smr-risk", method, params }), cache: "no-store", signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new ProviderError(`Solana RPC ${method} failed (${res.status})`, res.status);
    const body = (await res.json()) as RpcOk<T>;
    if (body.error) throw new ProviderError(`Solana RPC ${method} error: ${String(body.error.message ?? "unknown").slice(0, 120)}`);
    return body.result ?? null;
  }

  /**
   * The largest holders: 4 requests (mint, largest token accounts, their owners, what the owners are).
   * Owners that are not plain wallets are pools, vaults or other program accounts.
   */
  async fetchHolders(mint: string): Promise<{ largest: { address: string; amount: string; decimals: number }[]; owners: (string | null)[]; ownerProgram: Map<string, OwnerProgram>; supply: string | null } | null> {
    const auth = parseMintAuthorities(await this.rpc("getAccountInfo", [mint, { encoding: "jsonParsed" }]));
    const raw = await this.rpc<{ value?: Array<{ address?: string; amount?: string; decimals?: number }> }>("getTokenLargestAccounts", [mint]);
    const largest = (raw?.value ?? []).flatMap((v) => (typeof v.address === "string" && typeof v.amount === "string" ? [{ address: v.address, amount: v.amount, decimals: Number(v.decimals ?? 0) }] : []));
    if (!largest.length) return null;
    const accounts = await this.rpc<{ value?: Array<{ data?: { parsed?: { info?: { owner?: unknown } } } } | null> }>("getMultipleAccounts", [largest.map((l) => l.address), { encoding: "jsonParsed" }]);
    const owners = largest.map((_, i) => {
      const o = accounts?.value?.[i]?.data?.parsed?.info?.owner;
      return typeof o === "string" ? o : null;
    });
    const distinct = [...new Set(owners.filter((o): o is string => o !== null))];
    const ownerProgram = new Map<string, OwnerProgram>();
    if (distinct.length) {
      const info = await this.rpc<{ value?: Array<{ owner?: string } | null> }>("getMultipleAccounts", [distinct, { encoding: "base64", dataSlice: { offset: 0, length: 0 } }]);
      distinct.forEach((o, i) => {
        const a = info?.value?.[i];
        ownerProgram.set(o, !a ? "missing" : a.owner === SYSTEM_PROGRAM ? "system" : "program");
      });
    }
    return { largest, owners, ownerProgram, supply: auth?.supply ?? null };
  }

  /** Returns null for non-Solana chains (not attempted). Partial failures yield `unknown` fields, not guesses. */
  async fetchRisk(chain: string, mint: string): Promise<TokenRiskEvidence | null> {
    if (chain !== "solana") return null;
    let auth: ReturnType<typeof parseMintAuthorities> = null;
    let top: { top1: number | null; top10: number | null } = { top1: null, top10: null };
    try {
      auth = parseMintAuthorities(await this.rpc("getAccountInfo", [mint, { encoding: "jsonParsed" }]));
    } catch { /* leave unknown */ }
    try {
      const largest = await this.rpc<{ value?: Array<{ amount?: string }> }>("getTokenLargestAccounts", [mint]);
      top = concentration((largest?.value ?? []).map((v) => String(v.amount ?? "")), auth?.supply ?? null);
    } catch { /* leave unknown */ }
    return {
      mintAuthority: auth?.mintAuthority ?? "unknown",
      freezeAuthority: auth?.freezeAuthority ?? "unknown",
      top1HolderPct: top.top1,
      top10HolderPct: top.top10,
    };
  }
}
