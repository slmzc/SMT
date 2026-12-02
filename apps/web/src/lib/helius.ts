import "server-only";
import {
  ProviderError,
  type LargeHolderProvider,
  type RawHistoryPage,
  type RawHolderPage,
  type RawHolderRow,
  type TokenActivityProvider,
  type TradeHistoryProvider,
  type TransferHistoryProvider,
} from "@smia/shared";

const BASE = "https://api.helius.xyz/v0/addresses";
const RPC_BASE = "https://mainnet.helius-rpc.com";
const PAGE_SIZE = 100;

/**
 * Helius enhanced-transactions & DAS RPC adapter (server only).
 * NOTE: written from Helius' documented API; NOT yet exercised against the live service from the build
 * environment. Errors never include the request URL, because the URL carries the API key.
 */
export class HeliusProvider implements TradeHistoryProvider, TransferHistoryProvider, TokenActivityProvider, LargeHolderProvider {
  readonly id = "helius";

  constructor(
    private readonly apiKey: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  fetchSwapHistory(address: string, opts: { maxPages: number }): Promise<RawHistoryPage> {
    return this.fetchPages(address, "SWAP", opts.maxPages);
  }

  /** M3: TRANSFER-type enhanced transactions (native + SPL token transfers). Same paging / rate-limit semantics as swaps. */
  fetchTransferHistory(address: string, opts: { maxPages: number }): Promise<RawHistoryPage> {
    return this.fetchPages(address, "TRANSFER", opts.maxPages);
  }

  /**
   * M4.4: SWAP-type enhanced transactions for a token mint address.
   * UNVERIFIED ASSUMPTION: Helius `/v0/addresses/{mint}/transactions?type=SWAP` accepts a token mint and
   * returns swaps newest-first; same paging / rate-limit semantics as wallet history. Check ascending order
   * support and real response shape with `scripts/probe-helius.mjs` (see `docs/providers.md`).
   */
  fetchTokenSwapHistory(mint: string, opts: { maxPages: number; before?: string }): Promise<RawHistoryPage> {
    return this.fetchPages(mint, "SWAP", opts.maxPages, opts.before);
  }

  /**
   * Oldest transactions of a mint first (`sort-order=asc`, `after-signature` paging), so early buyers are in the first pages.
   * No `type` filter: bonding-curve buys are not always labelled SWAP. Not exercised against the live service.
   */
  async fetchTokenEarliestHistory(mint: string, opts: { maxPages: number }): Promise<RawHistoryPage> {
    const transactions: unknown[] = [];
    let after: string | undefined;
    let pagesFetched = 0;
    let reachedEnd = false;
    let rateLimited = false;
    while (pagesFetched < opts.maxPages) {
      const url = new URL(`${BASE}/${encodeURIComponent(mint)}/transactions`);
      url.searchParams.set("api-key", this.apiKey);
      url.searchParams.set("sort-order", "asc");
      url.searchParams.set("limit", String(PAGE_SIZE));
      if (after) url.searchParams.set("after-signature", after);
      let res: Response;
      try {
        res = await this.fetchImpl(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(15_000), cache: "no-store" });
      } catch {
        throw new ProviderError("Could not reach Helius (network error or timeout).");
      }
      if (res.status === 429) {
        rateLimited = true;
        break;
      }
      if (res.status === 401 || res.status === 403) throw new ProviderError("Helius rejected the API key (check HELIUS_API_KEY).", res.status);
      if (!res.ok) throw new ProviderError(`Helius returned HTTP ${res.status}.`, res.status);
      const page: unknown = await res.json().catch(() => null);
      if (!Array.isArray(page)) throw new ProviderError("Helius returned an unexpected response shape.");
      pagesFetched++;
      transactions.push(...page);
      const last = page[page.length - 1] as { signature?: unknown } | undefined;
      if (page.length < PAGE_SIZE) {
        reachedEnd = true;
        break;
      }
      if (typeof last?.signature !== "string") break;
      after = last.signature;
    }
    return { transactions, pagesFetched, reachedEnd, rateLimited, nextCursor: null };
  }

  /**
   * M4.5: Top holders for a token mint via Helius DAS `getTokenAccounts`.
   * UNVERIFIED ASSUMPTION: `getTokenAccounts` on `mainnet.helius-rpc.com` is assumed to accept `{ mint, limit }`
   * and return `{ result: { total, limit, token_accounts: [{ address, owner, amount, ... }] } }`.
   * Because DAS `getTokenAccounts` does not guarantee balance-descending sort order, we request up to
   * `Math.min(1000, Math.max(opts.limit * 5, 100))` accounts in 1 call and sort descending by amount locally.
   */
  async fetchTopHolders(mint: string, opts: { limit: number }): Promise<RawHolderPage> {
    const url = new URL(RPC_BASE);
    url.searchParams.set("api-key", this.apiKey);
    const requestLimit = Math.min(1000, Math.max(opts.limit * 5, 100));

    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: "smia-holders",
          method: "getTokenAccounts",
          params: { mint, limit: requestLimit },
        }),
        signal: AbortSignal.timeout(15_000),
        cache: "no-store",
      });
    } catch {
      throw new ProviderError("Could not reach Helius RPC (network error or timeout).");
    }

    if (res.status === 429) {
      return { holders: [], complete: false, rateLimited: true };
    }
    if (res.status === 401 || res.status === 403) {
      throw new ProviderError("Helius rejected the API key (check HELIUS_API_KEY).", res.status);
    }
    if (!res.ok) {
      throw new ProviderError(`Helius RPC returned HTTP ${res.status}.`, res.status);
    }

    let body: unknown;
    try {
      body = await res.json();
    } catch {
      throw new ProviderError("Helius RPC returned a response that is not valid JSON.");
    }

    const rpc = body as { error?: { message?: string }; result?: { total?: number; token_accounts?: unknown[] } } | null;
    if (!rpc || typeof rpc !== "object") {
      throw new ProviderError("Helius RPC returned an unexpected response shape.");
    }
    if (rpc.error) {
      throw new ProviderError(`Helius RPC error: ${rpc.error.message ?? "unknown error"}`);
    }
    const rawAccounts = rpc.result?.token_accounts;
    if (!Array.isArray(rawAccounts)) {
      throw new ProviderError("Helius RPC returned an unexpected token_accounts shape.");
    }

    const parsed: RawHolderRow[] = [];
    for (const item of rawAccounts) {
      if (!item || typeof item !== "object") continue;
      const r = item as Record<string, unknown>;
      const address = typeof r.address === "string" ? r.address : "";
      const owner = typeof r.owner === "string" ? r.owner : "";
      const amountVal = r.amount;
      const amount = typeof amountVal === "string" ? amountVal : typeof amountVal === "number" && Number.isFinite(amountVal) ? String(Math.trunc(amountVal)) : "";
      const decimals = typeof r.decimals === "number" && Number.isFinite(r.decimals) ? r.decimals : 0;
      if (!address || !owner || !/^\d+$/.test(amount) || amount === "0") continue;
      parsed.push({ address, owner, amount, decimals });
    }

    parsed.sort((a, b) => {
      const diff = BigInt(b.amount) - BigInt(a.amount);
      return diff > 0n ? 1 : diff < 0n ? -1 : 0;
    });

    const total = typeof rpc.result?.total === "number" ? rpc.result.total : rawAccounts.length;
    const complete = rawAccounts.length < requestLimit || total <= rawAccounts.length;
    return {
      holders: parsed.slice(0, opts.limit),
      complete,
      rateLimited: false,
    };
  }

  /** `startBefore` (SMR-M5) resumes older history after a previously returned `nextCursor`. */
  private async fetchPages(address: string, type: "SWAP" | "TRANSFER", maxPages: number, startBefore?: string): Promise<RawHistoryPage> {
    const transactions: unknown[] = [];
    let before: string | undefined = startBefore;
    let pagesFetched = 0;
    let reachedEnd = false;
    let rateLimited = false;
    let unpageable = false;

    while (pagesFetched < maxPages) {
      const url = new URL(`${BASE}/${encodeURIComponent(address)}/transactions`);
      url.searchParams.set("api-key", this.apiKey);
      url.searchParams.set("type", type);
      url.searchParams.set("limit", String(PAGE_SIZE));
      if (before) url.searchParams.set("before", before);

      let res: Response;
      try {
        res = await this.fetchImpl(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(15_000), cache: "no-store" });
      } catch {
        throw new ProviderError("Could not reach Helius (network error or timeout).");
      }
      if (res.status === 429) {
        rateLimited = true;
        break;
      }
      if (res.status === 401 || res.status === 403) throw new ProviderError("Helius rejected the API key (check HELIUS_API_KEY).", res.status);
      if (!res.ok) throw new ProviderError(`Helius returned HTTP ${res.status}.`, res.status);

      let page: unknown;
      try {
        page = await res.json();
      } catch {
        throw new ProviderError("Helius returned a response that is not valid JSON.");
      }
      if (!Array.isArray(page)) throw new ProviderError("Helius returned an unexpected response shape.");
      pagesFetched++;
      transactions.push(...page);
      if (page.length < PAGE_SIZE) {
        reachedEnd = true;
        break;
      }
      const last = page[page.length - 1] as { signature?: unknown } | undefined;
      if (typeof last?.signature !== "string") {
        unpageable = true; // cannot paginate further: treat as NOT reaching the end and offer no cursor
        break;
      }
      before = last.signature;
    }
    // `before` is always the signature to continue with (the last one fetched, or the one we started from when nothing was fetched).
    return { transactions, pagesFetched, reachedEnd, rateLimited, nextCursor: reachedEnd || unpageable ? null : (before ?? null) };
  }
}
