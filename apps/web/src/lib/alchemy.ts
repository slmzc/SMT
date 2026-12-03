import "server-only";
import {
  ProviderError, groupEvmTransfers, normalizeEvmBatch,
  type EvmChain, type EvmTransfer, type RawHistoryPage, type TradeHistoryProvider,
} from "@smia/shared";

const HOST: Record<EvmChain, string> = { ethereum: "eth-mainnet", base: "base-mainnet", bnb: "bnb-mainnet", robinhood: "robinhood-mainnet" };
const MAX_BLOCK_LOOKUPS = 100;
type Rec = Record<string, unknown>;

class RpcError extends Error {}
class Limited extends ProviderError {
  constructor() {
    super("Alchemy rate limit or call limit reached.", 429);
  }
}

/**
 * Alchemy Transfers API adapter (server only). Written from Alchemy's documented API; NOT yet exercised against the live
 * service. Which networks report `internal` transfers and block timestamps differs, so a rejected request is retried
 * without them. Errors never include the URL, which carries the key.
 */
export class AlchemyProvider implements TradeHistoryProvider {
  readonly id = "alchemy";
  readonly chains: readonly EvmChain[];
  /** HTTP requests made; each one counts against the app's daily cap for this chain. */
  calls = 0;
  /** False when the network rejected `internal`: sales paid in the native coin are then not visible. */
  internalIncluded = true;
  private metadata = true;
  private pages = 0;

  constructor(
    private readonly chain: EvmChain,
    private readonly apiKey: string,
    private readonly opts: { maxCalls: number; fetchImpl?: typeof fetch },
  ) {
    this.chains = [chain];
  }

  normalize(transactions: readonly unknown[], address: string) {
    return normalizeEvmBatch(transactions, address);
  }

  async rpc(method: string, params: unknown[]): Promise<unknown> {
    if (this.calls >= this.opts.maxCalls) throw new Limited();
    this.calls++;
    let res: Response;
    try {
      res = await (this.opts.fetchImpl ?? fetch)(this.url(), {
        method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, cache: "no-store",
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), signal: AbortSignal.timeout(15_000),
      });
    } catch {
      throw new ProviderError("Could not reach Alchemy (network error or timeout).");
    }
    if (res.status === 429) throw new Limited();
    if (res.status === 401) throw new ProviderError(`Alchemy rejected the key for ${this.chain}.`, 401);
    if (res.status === 403) throw new ProviderError(`Alchemy refused the request for ${this.chain}. Check the key and that this network is enabled for the Alchemy app.`, 403);
    const body = (await res.json().catch(() => null)) as { result?: unknown; error?: { message?: string } } | null;
    if (body?.error) throw new RpcError(String(body.error.message ?? "unknown error").slice(0, 200));
    if (!res.ok || !body) throw new ProviderError(`Alchemy returned HTTP ${res.status}.`, res.status);
    return body.result;
  }

  /** Several reads in one request (counted as one request per ten reads). A read that fails answers null. */
  async batch(calls: [string, unknown[]][]): Promise<unknown[]> {
    if (!calls.length) return [];
    const cost = Math.ceil(calls.length / 10);
    if (this.calls + cost > this.opts.maxCalls) throw new Limited();
    this.calls += cost;
    const res = await (this.opts.fetchImpl ?? fetch)(this.url(), {
      method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, cache: "no-store",
      body: JSON.stringify(calls.map(([method, params], id) => ({ jsonrpc: "2.0", id, method, params }))), signal: AbortSignal.timeout(15_000),
    }).catch(() => null);
    const body = res?.ok ? ((await res.json().catch(() => null)) as { id: number; result?: unknown }[] | null) : null;
    if (!Array.isArray(body)) throw new ProviderError("Alchemy batch request failed.", res?.status);
    const byId = new Map(body.map((r) => [r.id, r.result ?? null]));
    return calls.map((_, i) => byId.get(i) ?? null);
  }

  private url(): string {
    return `https://${HOST[this.chain]}.g.alchemy.com/v2/${encodeURIComponent(this.apiKey)}`;
  }

  async transfersPage(filter: Rec): Promise<{ rows: Rec[]; pageKey?: string }> {
    for (let attempt = 0; ; attempt++) {
      const category = ["external", "erc20", ...(this.internalIncluded ? ["internal"] : [])];
      try {
        const r = (await this.rpc("alchemy_getAssetTransfers", [{ fromBlock: "0x0", toBlock: "latest", order: "desc", maxCount: "0x3e8", excludeZeroValue: true, ...(this.metadata ? { withMetadata: true } : {}), category, ...filter }])) as { transfers?: unknown; pageKey?: string } | undefined;
        if (!Array.isArray(r?.transfers)) throw new ProviderError("Alchemy returned an unexpected response shape.");
        return { rows: r.transfers as Rec[], pageKey: r.pageKey };
      } catch (e) {
        if (!(e instanceof RpcError)) throw e;
        if (attempt < 3 && this.internalIncluded && /internal|categor/i.test(e.message)) this.internalIncluded = false;
        else if (attempt < 3 && this.metadata && /metadata/i.test(e.message)) this.metadata = false;
        else throw new ProviderError(`Alchemy error: ${e.message}`);
      }
    }
  }

  async fetchSwapHistory(address: string, opts: { maxPages: number }): Promise<RawHistoryPage> {
    const me = address.toLowerCase();
    const all: EvmTransfer[] = [];
    let floor = -1;
    let reachedEnd = true;
    let rateLimited = false;
    for (const side of ["toAddress", "fromAddress"] as const) {
      let pageKey: string | undefined;
      let oldest = Number.MAX_SAFE_INTEGER;
      let complete = false;
      try {
        for (let page = 0; page < opts.maxPages && !complete; page++) {
          const r = await this.transfersPage({ [side]: me, ...(pageKey ? { pageKey } : {}) });
          this.pages++;
          for (const row of r.rows) {
            const t = toTransfer(row);
            if (!t) continue;
            all.push(t);
            oldest = Math.min(oldest, t.block);
          }
          pageKey = r.pageKey;
          complete = !pageKey;
        }
      } catch (e) {
        if (!(e instanceof Limited)) throw e;
        rateLimited = true;
      }
      if (!complete) {
        reachedEnd = false;
        // Nothing read in this direction: no block is complete.
        floor = Math.max(floor, oldest);
      }
    }
    const transactions = groupEvmTransfers(this.chain, all, floor);
    await this.addTimestamps(transactions.flatMap((t) => t.transfers));
    return { transactions, pagesFetched: this.pages, reachedEnd, rateLimited };
  }

  /** For networks that return no block time: one lookup per block, newest first, bounded. */
  async addTimestamps(transfers: EvmTransfer[]): Promise<void> {
    const blocks = [...new Set(transfers.filter((t) => !t.at).map((t) => t.block))].slice(0, MAX_BLOCK_LOOKUPS);
    const times = new Map<number, string>();
    try {
      for (const block of blocks) {
        const r = (await this.rpc("eth_getBlockByNumber", [`0x${block.toString(16)}`, false])) as { timestamp?: string } | null;
        const ts = Number(r?.timestamp);
        if (Number.isFinite(ts) && ts > 0) times.set(block, new Date(ts * 1000).toISOString());
      }
    } catch (e) {
      if (!(e instanceof Limited) && !(e instanceof RpcError)) throw e;
    }
    for (const t of transfers) t.at ??= times.get(t.block) ?? null;
  }
}

export function toTransfer(row: Record<string, unknown>): EvmTransfer | null {
  const raw = (row.rawContract ?? {}) as { value?: string | null; address?: string | null; decimal?: string | null };
  const native = row.category === "external" || row.category === "internal";
  const decimals = Number(raw.decimal ?? (native ? 18 : NaN));
  const amount = raw.value && Number.isFinite(decimals) ? Number(BigInt(raw.value)) / 10 ** decimals : Number(row.value ?? NaN);
  const block = Number(row.blockNum);
  const token = native ? null : String(raw.address ?? "").toLowerCase();
  if (typeof row.hash !== "string" || typeof row.from !== "string" || typeof row.to !== "string" || token === "" || !(amount > 0) || !Number.isFinite(block)) return null;
  const at = (row.metadata as { blockTimestamp?: string } | undefined)?.blockTimestamp;
  return {
    id: String(row.uniqueId ?? `${row.hash}:${row.category}:${row.from}:${row.to}:${token}:${amount}`),
    hash: row.hash, block, at: at ?? null, from: row.from.toLowerCase(), to: row.to.toLowerCase(), token, amount,
  };
}

