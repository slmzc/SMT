import "server-only";
import { ProviderError, isValidAddress, type WalletBalance, type WalletBalanceProvider } from "@smia/shared";

const RPC = "https://mainnet.helius-rpc.com";
const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const MAX_TOKEN_ROWS = 500;

interface ParsedTokenAccount {
  account?: { data?: { parsed?: { info?: { mint?: string; tokenAmount?: { amount?: string; decimals?: number } } } } };
}

/**
 * Solana wallet balances through Helius RPC: native SOL (getBalance, lamports) and SPL token accounts
 * (getTokenAccountsByOwner, jsonParsed). Zero-balance accounts are dropped; rows are capped. Server only.
 * Errors never include the URL because it carries the API key. NOT verified against the live service (fixture-tested).
 */
export class HeliusBalanceProvider implements WalletBalanceProvider {
  readonly id = "helius-balance";
  constructor(
    private readonly apiKey: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  private async rpc<T>(method: string, params: unknown[]): Promise<T> {
    let res: Response;
    try {
      res = await this.fetchImpl(`${RPC}/?api-key=${encodeURIComponent(this.apiKey)}`, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: "smr-balance", method, params }),
        signal: AbortSignal.timeout(15_000),
        cache: "no-store",
      });
    } catch {
      throw new ProviderError("Could not reach Helius RPC (network error or timeout).");
    }
    if (res.status === 429) throw new ProviderError("Helius rate limit reached (429).", 429);
    if (res.status === 401 || res.status === 403) throw new ProviderError(`Helius rejected the API key (${res.status}).`, res.status);
    if (!res.ok) throw new ProviderError(`Helius RPC ${method} failed (${res.status}).`, res.status);
    const body = (await res.json()) as { result?: T; error?: { message?: string } };
    if (body.error) throw new ProviderError(`Helius RPC ${method} error: ${String(body.error.message ?? "unknown").slice(0, 120)}`);
    if (body.result === undefined) throw new ProviderError(`Helius RPC ${method} returned no result.`);
    return body.result;
  }

  async fetchBalances(chain: string, address: string): Promise<WalletBalance | null> {
    if (chain !== "solana" || !isValidAddress("solana", address)) return null;
    const [native, tokens] = await Promise.all([
      this.rpc<{ value: number }>("getBalance", [address]),
      this.rpc<{ value: ParsedTokenAccount[] }>("getTokenAccountsByOwner", [address, { programId: TOKEN_PROGRAM }, { encoding: "jsonParsed" }]),
    ]);
    const tokenBalances = (tokens.value ?? []).flatMap((row) => {
      const info = row.account?.data?.parsed?.info;
      const amount = info?.tokenAmount?.amount;
      if (!info?.mint || typeof amount !== "string" || !/^\d+$/.test(amount) || /^0+$/.test(amount)) return [];
      return [{ mint: info.mint, amount, decimals: info.tokenAmount?.decimals }];
    });
    tokenBalances.sort((a, b) => (BigInt(b.amount) > BigInt(a.amount) ? 1 : BigInt(b.amount) < BigInt(a.amount) ? -1 : 0));
    return {
      chain,
      address,
      nativeBalance: typeof native.value === "number" ? String(native.value) : undefined,
      tokenBalances: tokenBalances.slice(0, MAX_TOKEN_ROWS),
      source: this.id,
      fetchedAt: new Date().toISOString(),
    };
  }
}
