import "server-only";
import {
  EVM_NATIVE, EVM_STABLES, WRAPPED_NATIVE,
  type EvmChain, type EvmTransfer, type RawHistoryPage, type Transfer, type TransferHistoryProvider, type TransferNormalizeSummary,
} from "@smia/shared";
import { AlchemyProvider, toTransfer } from "./alchemy";

const ZERO = "0x0000000000000000000000000000000000000000";
const DEAD = "0x000000000000000000000000000000000000dead";
const MAX_CODE_CHECKS = 80;

/**
 * Money movements of one EVM wallet for relationship tracing.
 * Only the chain's coin, its wrapped form and listed stablecoins count: any contract can emit a token "transfer" naming
 * someone else's address, so other tokens would let spam invent relationships. Counterparties that are contracts (pools,
 * routers, exchanges' contracts, smart wallets) are left out; only plain accounts can link wallets.
 */
export class EvmTransferProvider implements TransferHistoryProvider {
  readonly id: string;
  readonly chains: readonly EvmChain[];
  readonly fundingMayBeHidden = true;
  private readonly contracts = new Map<string, boolean>();

  constructor(private readonly chain: EvmChain, private readonly alchemy: AlchemyProvider) {
    this.id = `alchemy:${chain}`;
    this.chains = [chain];
  }

  async fetchTransferHistory(address: string, opts: { maxPages: number }): Promise<RawHistoryPage> {
    const me = address.toLowerCase();
    const before = this.alchemy.calls;
    const stables = EVM_STABLES[this.chain];
    const list: EvmTransfer[] = [];
    let reachedEnd = true;
    const perSide = Math.max(1, Math.floor(opts.maxPages / 2));
    for (const side of ["toAddress", "fromAddress"] as const) {
      let pageKey: string | undefined;
      for (let page = 0; page < perSide; page++) {
        const r = await this.alchemy.transfersPage({ [side]: me, ...(pageKey ? { pageKey } : {}) });
        for (const row of r.rows) {
          const t = toTransfer(row);
          if (t) list.push(t);
        }
        pageKey = r.pageKey;
        if (!pageKey) break;
      }
      if (pageKey) reachedEnd = false;
    }
    const money = list.flatMap((t) => {
      const coin = t.token === null || t.token === WRAPPED_NATIVE[this.chain];
      if (!coin && !(stables[t.token!] && t.amount >= 1)) return [];
      const other = t.from === me ? t.to : t.from;
      if (t.from === t.to || other === ZERO || other === DEAD || other === WRAPPED_NATIVE[this.chain]) return [];
      return [{ ...t, token: coin ? null : t.token }];
    });
    const unknown = [...new Set(money.map((t) => (t.from === me ? t.to : t.from)))].filter((a) => !this.contracts.has(a));
    const others = unknown.slice(0, MAX_CODE_CHECKS);
    const codes = await this.alchemy.batch(others.map((a) => ["eth_getCode", [a, "latest"]]));
    others.forEach((a, i) => {
      const code = codes[i];
      // 0xef0100… is a plain account that delegates to code (EIP-7702); it is still one person's account.
      if (typeof code === "string") this.contracts.set(a, code.length > 2 && !code.toLowerCase().startsWith("0xef0100"));
    });
    if (others.length < unknown.length || others.some((a) => !this.contracts.has(a))) reachedEnd = false;
    // An address whose code was not checked is left out rather than assumed to be a person.
    const people = money.filter((t) => this.contracts.get(t.from === me ? t.to : t.from) === false);
    await this.alchemy.addTimestamps(people);
    return { transactions: people, pagesFetched: this.alchemy.calls - before, reachedEnd, rateLimited: false };
  }

  normalizeTransfers(transactions: readonly unknown[]): TransferNormalizeSummary {
    const out: Transfer[] = [];
    let unparsed = 0;
    for (const t of transactions as EvmTransfer[]) {
      if (!t.at) { unparsed++; continue; }
      out.push({ signature: t.hash, blockTime: t.at, from: t.from, to: t.to, mint: t.token ?? EVM_NATIVE, amount: t.amount });
    }
    return { transfers: out, parsed: out.length, ignored: 0, unparsed, unparsedReasons: unparsed ? { "missing timestamp": unparsed } : {} };
  }
}

