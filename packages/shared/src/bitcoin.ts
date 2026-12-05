/**
 * Bitcoin addresses and transactions: checking an address, working out what one transaction did to ONE tracked address
 * (inflow, outflow, net, who was on the other side), and adding the flows up. Pure logic; the web layer fetches.
 *
 * Bitcoin has UTXOs, not balances: a transaction spends whole outputs and sends the rest back to the sender as "change".
 * So the effect on an address is the sum of outputs paid to it minus the sum of its outputs spent. Everything here is
 * observed from the public chain; who owns an address is only what the user wrote down, never guessed.
 */
export const SATS_PER_BTC = 100_000_000;
export const sats = (btc: number) => Math.round(btc * SATS_PER_BTC);
export const toBtc = (s: number) => s / SATS_PER_BTC;

// ---- address check (mainnet only) ------------------------------------------------------------------------------------------------

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const K = [0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2];

function sha256(data: Uint8Array): Uint8Array {
  const h = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  const len = data.length;
  const padded = new Uint8Array(((len + 9 + 63) >> 6) << 6);
  padded.set(data);
  padded[len] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, Math.floor((len * 8) / 0x100000000));
  view.setUint32(padded.length - 4, (len * 8) >>> 0);
  const w = new Array<number>(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let o = 0; o < padded.length; o += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(o + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15]!, 7) ^ rotr(w[i - 15]!, 18) ^ (w[i - 15]! >>> 3);
      const s1 = rotr(w[i - 2]!, 17) ^ rotr(w[i - 2]!, 19) ^ (w[i - 2]! >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h as [number, number, number, number, number, number, number, number];
    for (let i = 0; i < 64; i++) {
      const t1 = (hh + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[i]! + w[i]!) >>> 0;
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      hh = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h[0] = (h[0]! + a) >>> 0; h[1] = (h[1]! + b) >>> 0; h[2] = (h[2]! + c) >>> 0; h[3] = (h[3]! + d) >>> 0;
    h[4] = (h[4]! + e) >>> 0; h[5] = (h[5]! + f) >>> 0; h[6] = (h[6]! + g) >>> 0; h[7] = (h[7]! + hh) >>> 0;
  }
  const out = new Uint8Array(32);
  const ov = new DataView(out.buffer);
  h.forEach((x, i) => ov.setUint32(i * 4, x));
  return out;
}

function base58check(s: string): { version: number; payload: Uint8Array } | null {
  let n = 0n;
  for (const ch of s) {
    const i = B58.indexOf(ch);
    if (i < 0) return null;
    n = n * 58n + BigInt(i);
  }
  const bytes: number[] = [];
  while (n > 0n) { bytes.unshift(Number(n & 0xffn)); n >>= 8n; }
  for (const ch of s) { if (ch !== "1") break; bytes.unshift(0); }
  if (bytes.length !== 25) return null;
  const body = Uint8Array.from(bytes.slice(0, 21));
  const sum = sha256(sha256(body)).slice(0, 4);
  if (!sum.every((b, i) => b === bytes[21 + i])) return null;
  return { version: body[0]!, payload: body.slice(1) };
}

const CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
function polymod(values: number[]): number {
  const G = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  let chk = 1;
  for (const v of values) {
    const top = chk >>> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    for (let i = 0; i < 5; i++) if ((top >>> i) & 1) chk ^= G[i]!;
  }
  return chk >>> 0;
}
function bech32(s: string): { version: number; programLength: number } | null {
  if (s !== s.toLowerCase() && s !== s.toUpperCase()) return null;
  const a = s.toLowerCase();
  const pos = a.lastIndexOf("1");
  if (pos < 1 || pos + 7 > a.length || a.length > 90 || a.slice(0, pos) !== "bc") return null;
  const data: number[] = [];
  for (const ch of a.slice(pos + 1)) {
    const i = CHARSET.indexOf(ch);
    if (i < 0) return null;
    data.push(i);
  }
  const hrp = [...a.slice(0, pos)].map((c) => c.charCodeAt(0));
  const check = polymod([...hrp.map((x) => x >> 5), 0, ...hrp.map((x) => x & 31), ...data]);
  const version = data[0]!;
  if (version > 16) return null;
  if (check !== (version === 0 ? 1 : 0x2bc830a3)) return null;
  // Re-pack the 5-bit groups (without the version and the 6 check symbols) into bytes.
  let acc = 0, bits = 0, count = 0;
  for (const v of data.slice(1, -6)) { acc = (acc << 5) | v; bits += 5; if (bits >= 8) { bits -= 8; count++; acc &= (1 << bits) - 1; } }
  if (bits >= 5 || acc !== 0) return null;
  if (count < 2 || count > 40 || (version === 0 && count !== 20 && count !== 32) || (version === 1 && count !== 32)) return null;
  return { version, programLength: count };
}

export type BtcAddressType = "p2pkh" | "p2sh" | "p2wpkh" | "p2wsh" | "p2tr" | "witness";

/** The type of a mainnet address whose checksum is right, or null. Test-network addresses are refused. */
export function btcAddressType(address: string): BtcAddressType | null {
  const a = address.trim();
  if (/^bc1/i.test(a)) {
    const r = bech32(a);
    if (!r) return null;
    if (r.version === 0) return r.programLength === 20 ? "p2wpkh" : "p2wsh";
    return r.version === 1 ? "p2tr" : "witness";
  }
  const b = base58check(a);
  if (!b) return null;
  return b.version === 0 ? "p2pkh" : b.version === 5 ? "p2sh" : null;
}
export const isBtcAddress = (a: string) => btcAddressType(a) !== null;
/** Bech32 addresses are case-insensitive (store lower case); base58 ones are case-sensitive (keep as written). */
export const normalizeBtcAddress = (a: string) => (/^bc1/i.test(a.trim()) ? a.trim().toLowerCase() : a.trim());

// ---- one transaction, seen from one address -----------------------------------------------------------------------------------------

export interface BtcCounterparty { address: string; sats: number }

export interface BtcTxEffect {
  txid: string;
  confirmed: boolean;
  blockHeight: number | null;
  /** Seconds since the epoch; null while unconfirmed. */
  blockTime: number | null;
  /** Paid to the address by this transaction. */
  inSats: number;
  /** Spent from the address by this transaction (includes change that came back to it). */
  outSats: number;
  /** inSats - outSats. Positive: the address received; negative: it sent. */
  netSats: number;
  direction: "in" | "out" | "self";
  feeSats: number | null;
  /** The other side: for an inflow, the senders; for an outflow, the receivers. At most 8, biggest first. */
  counterparties: BtcCounterparty[];
  counterpartyCount: number;
  /** Many inputs or outputs: the transaction may be a batch (an exchange payout or a consolidation), not one payment. */
  batch: boolean;
}

const BATCH_AT = 15;
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const int = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.round(v) : null);

/** An Esplora / mempool.space transaction (`/address/:a/txs`). Anything that does not look right gives null. */
export function parseBtcTx(address: string, raw: unknown): BtcTxEffect | null {
  const t = obj(raw);
  const txid = typeof t?.txid === "string" && /^[0-9a-f]{64}$/.test(t.txid) ? t.txid : null;
  if (!t || !txid || !Array.isArray(t.vin) || !Array.isArray(t.vout)) return null;
  let inSats = 0, outSats = 0;
  const from = new Map<string, number>(), to = new Map<string, number>();
  for (const v of t.vin) {
    const p = obj(obj(v)?.prevout);
    const val = int(p?.value);
    const a = typeof p?.scriptpubkey_address === "string" ? p.scriptpubkey_address : null;
    if (val === null) continue;
    if (a === address) outSats += val;
    else from.set(a ?? "(no address)", (from.get(a ?? "(no address)") ?? 0) + val);
  }
  for (const v of t.vout) {
    const o = obj(v);
    const val = int(o?.value);
    const a = typeof o?.scriptpubkey_address === "string" ? o.scriptpubkey_address : typeof o?.scriptpubkey_type === "string" && o.scriptpubkey_type === "op_return" ? "(OP_RETURN)" : "(no address)";
    if (val === null) continue;
    if (a === address) inSats += val;
    else to.set(a, (to.get(a) ?? 0) + val);
  }
  if (inSats === 0 && outSats === 0) return null;
  const netSats = inSats - outSats;
  const direction: BtcTxEffect["direction"] = netSats > 0 ? "in" : netSats < 0 ? "out" : "self";
  const other = netSats > 0 ? from : to;
  const list = [...other.entries()].map(([a, s]) => ({ address: a, sats: s })).sort((x, y) => y.sats - x.sats);
  const status = obj(t.status);
  const confirmed = status?.confirmed === true;
  return {
    txid, confirmed, blockHeight: confirmed ? int(status?.block_height) : null, blockTime: confirmed ? int(status?.block_time) : null,
    inSats, outSats, netSats, direction, feeSats: int(t.fee), counterparties: list.slice(0, 8), counterpartyCount: list.length,
    batch: t.vin.length >= BATCH_AT || t.vout.length >= BATCH_AT,
  };
}

/** `/address/:a`: totals from the chain (confirmed) and from the memory pool (not yet in a block). */
export function parseBtcAddressStats(raw: unknown): { balanceSats: number; txCount: number; pendingNetSats: number } | null {
  const o = obj(raw);
  const c = obj(o?.chain_stats), m = obj(o?.mempool_stats);
  const f = int(c?.funded_txo_sum), s = int(c?.spent_txo_sum), n = int(c?.tx_count);
  if (!c || f === null || s === null || n === null) return null;
  const pending = (int(m?.funded_txo_sum) ?? 0) - (int(m?.spent_txo_sum) ?? 0);
  return { balanceSats: f - s + pending, txCount: n + (int(m?.tx_count) ?? 0), pendingNetSats: pending };
}

// ---- adding the flows up ------------------------------------------------------------------------------------------------------------

export const BTC_CATEGORIES = ["whale", "institution", "exchange", "miner", "personal", "other"] as const;
export type BtcCategory = (typeof BTC_CATEGORIES)[number];

export interface BtcFlow {
  inSats: number;
  outSats: number;
  netSats: number;
  txCount: number;
}
export const FLOW_WINDOWS = [{ id: "24h", hours: 24 }, { id: "7d", hours: 168 }, { id: "30d", hours: 720 }] as const;
export type FlowWindowId = (typeof FLOW_WINDOWS)[number]["id"];

export interface FlowRow { category: BtcCategory; address: string; netSats: number; inSats: number; outSats: number; seenAt: string }

/** Inflow and outflow per window and per category. Transactions between two tracked wallets are counted on both sides, so a total across categories would double count them: use `netSats` per category and treat the grand total with care. */
export function summarizeFlows(rows: readonly FlowRow[], now: Date): Record<FlowWindowId, Record<BtcCategory | "all", BtcFlow>> {
  const empty = (): BtcFlow => ({ inSats: 0, outSats: 0, netSats: 0, txCount: 0 });
  const out = {} as Record<FlowWindowId, Record<BtcCategory | "all", BtcFlow>>;
  for (const w of FLOW_WINDOWS) {
    const cut = now.getTime() - w.hours * 3_600_000;
    const by = Object.fromEntries([...BTC_CATEGORIES, "all"].map((k) => [k, empty()])) as Record<BtcCategory | "all", BtcFlow>;
    for (const r of rows) {
      if (Date.parse(r.seenAt) < cut) continue;
      for (const key of [r.category, "all"] as const) {
        const f = by[key];
        f.inSats += r.inSats; f.outSats += r.outSats; f.netSats += r.netSats; f.txCount++;
      }
    }
    out[w.id] = by;
  }
  return out;
}

// ---- stored shapes ---------------------------------------------------------------------------------------------------------------------

export interface BtcWallet {
  address: string;
  label: string;
  category: BtcCategory;
  active: boolean;
  addedAt: string;
  lastCheckedAt: string | null;
  lastError: string | null;
  balanceSats: number | null;
  txCount: number | null;
  /** The first reading is a starting point: older transactions are stored but never alerted. */
  baselineDone: boolean;
}

export interface BtcStoredTx extends BtcTxEffect {
  address: string;
  /** When the app first saw the transaction (used for flow windows, since a block time can be old on the first reading). */
  firstSeenAt: string;
  /** BTC price in USD at the time it was first seen, if known. */
  btcUsd: number | null;
  /** Seen after the starting reading, so it is "new". */
  isNew: boolean;
  notifiedAt: string | null;
}

export interface BtcBalancePoint { address: string; observedAt: string; balanceSats: number; btcUsd: number | null }

export interface BtcRepository {
  listWallets(): Promise<BtcWallet[]>;
  /** Adds a wallet, or names the existing one (and re-activates it). */
  upsertWallet(w: { address: string; label: string; category: BtcCategory }, now: string): Promise<{ existed: boolean }>;
  setActive(address: string, active: boolean): Promise<void>;
  removeWallet(address: string): Promise<void>;
  markChecked(address: string, o: { at: string; error: string | null; baselineDone: boolean; balanceSats?: number | null; txCount?: number | null }): Promise<void>;
  /** Stores transactions not stored before; returns only the new ones. A transaction already stored is updated (it may have confirmed). */
  saveTxs(txs: readonly BtcStoredTx[]): Promise<BtcStoredTx[]>;
  listTxs(opts?: { address?: string; sinceIso?: string; limit?: number; minAbsSats?: number }): Promise<BtcStoredTx[]>;
  markNotified(keys: readonly { address: string; txid: string }[], at: string): Promise<void>;
  addBalance(p: BtcBalancePoint): Promise<void>;
  listBalances(address: string, limit?: number): Promise<BtcBalancePoint[]>;
}

export class MemoryBtcRepository implements BtcRepository {
  private wallets = new Map<string, BtcWallet>();
  private txs = new Map<string, BtcStoredTx>();
  private balances: BtcBalancePoint[] = [];
  async listWallets() { return [...this.wallets.values()].sort((a, b) => a.addedAt.localeCompare(b.addedAt)).map((w) => ({ ...w })); }
  async upsertWallet(w: { address: string; label: string; category: BtcCategory }, now: string) {
    const cur = this.wallets.get(w.address);
    if (cur) { Object.assign(cur, { label: w.label, category: w.category, active: true }); return { existed: true }; }
    this.wallets.set(w.address, { ...w, active: true, addedAt: now, lastCheckedAt: null, lastError: null, balanceSats: null, txCount: null, baselineDone: false });
    return { existed: false };
  }
  async setActive(address: string, active: boolean) { const w = this.wallets.get(address); if (w) w.active = active; }
  async removeWallet(address: string) {
    this.wallets.delete(address);
    for (const k of [...this.txs.keys()]) if (k.startsWith(`${address}|`)) this.txs.delete(k);
    this.balances = this.balances.filter((b) => b.address !== address);
  }
  async markChecked(address: string, o: { at: string; error: string | null; baselineDone: boolean; balanceSats?: number | null; txCount?: number | null }) {
    const w = this.wallets.get(address);
    if (!w) return;
    w.lastCheckedAt = o.at; w.lastError = o.error; w.baselineDone = w.baselineDone || o.baselineDone;
    if (o.balanceSats !== undefined && o.balanceSats !== null) w.balanceSats = o.balanceSats;
    if (o.txCount !== undefined && o.txCount !== null) w.txCount = o.txCount;
  }
  async saveTxs(txs: readonly BtcStoredTx[]) {
    const fresh: BtcStoredTx[] = [];
    for (const t of txs) {
      const key = `${t.address}|${t.txid}`;
      const cur = this.txs.get(key);
      if (cur) this.txs.set(key, { ...cur, confirmed: t.confirmed, blockHeight: t.blockHeight, blockTime: t.blockTime, feeSats: t.feeSats });
      else { this.txs.set(key, structuredClone(t)); fresh.push(structuredClone(t)); }
    }
    return fresh;
  }
  async listTxs(o: { address?: string; sinceIso?: string; limit?: number; minAbsSats?: number } = {}) {
    return [...this.txs.values()]
      .filter((t) => (!o.address || t.address === o.address) && (!o.sinceIso || t.firstSeenAt >= o.sinceIso) && Math.abs(t.netSats) >= (o.minAbsSats ?? 0))
      .sort((a, b) => (b.blockTime ?? Number.MAX_SAFE_INTEGER) - (a.blockTime ?? Number.MAX_SAFE_INTEGER) || b.firstSeenAt.localeCompare(a.firstSeenAt))
      .slice(0, o.limit ?? 200).map((t) => structuredClone(t));
  }
  async markNotified(keys: readonly { address: string; txid: string }[], at: string) { for (const k of keys) { const t = this.txs.get(`${k.address}|${k.txid}`); if (t) t.notifiedAt = at; } }
  async addBalance(p: BtcBalancePoint) { this.balances.push({ ...p }); }
  async listBalances(address: string, limit = 200) { return this.balances.filter((b) => b.address === address).sort((a, b) => b.observedAt.localeCompare(a.observedAt)).slice(0, limit); }
}

// ---- entity cards ---------------------------------------------------------------------------------------------------------------------

export interface BtcEntityCard {
  /** The shared name. Wallets the user gave the same name form one entity (for example one exchange with many addresses). */
  name: string;
  categories: BtcCategory[];
  wallets: BtcWallet[];
  balanceSats: number;
  /** True when at least one address has not been read yet, so the total may be short. */
  incomplete: boolean;
  lastCheckedAt: string | null;
}

/** Groups wallets by name (case-insensitive), biggest balance first. */
export function btcEntityCards(wallets: readonly BtcWallet[]): BtcEntityCard[] {
  const by = new Map<string, BtcWallet[]>();
  for (const w of wallets) {
    const key = w.label.trim().toLowerCase();
    by.set(key, [...(by.get(key) ?? []), w]);
  }
  return [...by.values()]
    .map((list): BtcEntityCard => ({
      name: list[0]!.label, categories: [...new Set(list.map((w) => w.category))], wallets: [...list].sort((a, b) => (b.balanceSats ?? 0) - (a.balanceSats ?? 0)),
      balanceSats: list.reduce((n, w) => n + (w.balanceSats ?? 0), 0), incomplete: list.some((w) => w.balanceSats === null),
      lastCheckedAt: list.map((w) => w.lastCheckedAt).filter((x): x is string => !!x).sort().at(-1) ?? null,
    }))
    .sort((a, b) => b.balanceSats - a.balanceSats);
}
