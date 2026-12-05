/**
 * Smart-money perpetual positions on Hyperliquid: reading an account's open positions, telling what changed between two
 * readings, and choosing which traders to follow. Pure logic; the web layer fetches.
 *
 * Observations only. "Smart" is the app's own screen of the public leaderboard (see `selectSmartTraders`), not a forecast, and a
 * position list cannot say WHY a position disappeared (closed by the trader or liquidated) or what hedges sit elsewhere.
 */
export type PerpSide = "long" | "short";

export interface PerpPosition {
  coin: string;
  side: PerpSide;
  /** Absolute size in coin units. */
  size: number;
  entryPx: number | null;
  /** Notional value at the mark price, USD. */
  positionValue: number;
  unrealizedPnl: number | null;
  /** Return on the margin used (0.66 = 66 %). */
  roe: number | null;
  leverageType: "cross" | "isolated" | null;
  leverage: number | null;
  liquidationPx: number | null;
  marginUsed: number | null;
}

export interface PerpAccount {
  address: string;
  accountValue: number;
  totalNotional: number;
  marginUsed: number;
  withdrawable: number | null;
  positions: PerpPosition[];
  /** Exchange time of the reading, ms. */
  time: number | null;
}

const num = (v: unknown): number | null => {
  const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) ? n : null;
};
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const cleanCoin = (s: unknown) => (typeof s === "string" ? s.replace(/[^\p{L}\p{N}:._\-/]/gu, "").slice(0, 30) : "");

/** The `clearinghouseState` answer of the Hyperliquid info API. Anything that does not look right is dropped, never guessed. */
export function parsePerpAccount(address: string, body: unknown): PerpAccount | null {
  const b = obj(body);
  const summary = obj(b?.marginSummary);
  if (!b || !summary) return null;
  const accountValue = num(summary.accountValue);
  if (accountValue === null) return null;
  const positions: PerpPosition[] = [];
  for (const entry of Array.isArray(b.assetPositions) ? b.assetPositions : []) {
    const p = obj(obj(entry)?.position);
    const coin = cleanCoin(p?.coin);
    const szi = num(p?.szi);
    const value = num(p?.positionValue);
    if (!p || !coin || szi === null || szi === 0 || value === null) continue;
    const lev = obj(p.leverage);
    const type = lev?.type === "cross" || lev?.type === "isolated" ? lev.type : null;
    positions.push({
      coin, side: szi > 0 ? "long" : "short", size: Math.abs(szi), entryPx: num(p.entryPx), positionValue: Math.abs(value),
      unrealizedPnl: num(p.unrealizedPnl), roe: num(p.returnOnEquity), leverageType: type, leverage: num(lev?.value),
      liquidationPx: num(p.liquidationPx), marginUsed: num(p.marginUsed),
    });
  }
  return {
    address, accountValue, totalNotional: num(summary.totalNtlPos) ?? positions.reduce((n, p) => n + p.positionValue, 0), marginUsed: num(summary.totalMarginUsed) ?? 0,
    withdrawable: num(b.withdrawable), positions: positions.sort((a, c) => c.positionValue - a.positionValue), time: num(b.time),
  };
}

// ---- what changed -------------------------------------------------------------------------------------------------------------

export const PERP_EVENT_KINDS = ["opened", "closed", "increased", "reduced", "flipped", "leverage"] as const;
export type PerpEventKind = (typeof PERP_EVENT_KINDS)[number];

export interface PerpChange {
  coin: string;
  kind: PerpEventKind;
  sideBefore: PerpSide | null;
  sideAfter: PerpSide | null;
  sizeBefore: number | null;
  sizeAfter: number | null;
  notionalBefore: number | null;
  notionalAfter: number | null;
  entryBefore: number | null;
  entryAfter: number | null;
  leverageBefore: number | null;
  leverageAfter: number | null;
  /** For a closed position, the last unrealized PnL we saw (the realized result is not known from the position list). */
  lastUnrealizedPnl: number | null;
  /** A closed position that was within a few percent of its liquidation price at the last reading: it may have been liquidated. */
  nearLiquidation: boolean;
}

export const DEFAULT_MIN_NOTIONAL = 50_000;
export const DEFAULT_MIN_CHANGE_PCT = 10;
const NEAR_LIQUIDATION = 0.05;

const markPx = (p: PerpPosition) => (p.size > 0 ? p.positionValue / p.size : null);

/**
 * Compares two readings of one account. Only positions that were or are at least `minNotional` large are reported, and a size
 * change counts only above `minChangePct` of the earlier size (smaller moves are funding and rounding, not a decision).
 */
export function diffPositions(before: readonly PerpPosition[], after: readonly PerpPosition[], opts: { minNotional?: number; minChangePct?: number } = {}): PerpChange[] {
  const minNotional = opts.minNotional ?? DEFAULT_MIN_NOTIONAL;
  const minPct = opts.minChangePct ?? DEFAULT_MIN_CHANGE_PCT;
  const prev = new Map(before.map((p) => [p.coin, p]));
  const next = new Map(after.map((p) => [p.coin, p]));
  const out: PerpChange[] = [];
  const base = (coin: string): PerpChange => ({ coin, kind: "opened", sideBefore: null, sideAfter: null, sizeBefore: null, sizeAfter: null, notionalBefore: null, notionalAfter: null, entryBefore: null, entryAfter: null, leverageBefore: null, leverageAfter: null, lastUnrealizedPnl: null, nearLiquidation: false });
  for (const coin of new Set([...prev.keys(), ...next.keys()])) {
    const a = prev.get(coin);
    const b = next.get(coin);
    if (Math.max(a?.positionValue ?? 0, b?.positionValue ?? 0) < minNotional) continue;
    const c = base(coin);
    if (a) Object.assign(c, { sideBefore: a.side, sizeBefore: a.size, notionalBefore: a.positionValue, entryBefore: a.entryPx, leverageBefore: a.leverage });
    if (b) Object.assign(c, { sideAfter: b.side, sizeAfter: b.size, notionalAfter: b.positionValue, entryAfter: b.entryPx, leverageAfter: b.leverage });
    if (!a && b) { out.push({ ...c, kind: "opened" }); continue; }
    if (a && !b) {
      const mark = markPx(a);
      const near = a.liquidationPx !== null && mark !== null && mark > 0 && Math.abs(mark - a.liquidationPx) / mark < NEAR_LIQUIDATION;
      out.push({ ...c, kind: "closed", lastUnrealizedPnl: a.unrealizedPnl, nearLiquidation: near });
      continue;
    }
    if (!a || !b) continue;
    if (a.side !== b.side) { out.push({ ...c, kind: "flipped" }); continue; }
    const pct = a.size > 0 ? ((b.size - a.size) / a.size) * 100 : 0;
    if (Math.abs(pct) >= minPct) { out.push({ ...c, kind: pct > 0 ? "increased" : "reduced" }); continue; }
    if (a.leverage !== null && b.leverage !== null && Math.abs(a.leverage - b.leverage) >= 1) out.push({ ...c, kind: "leverage" });
  }
  return out.sort((x, y) => Math.max(y.notionalAfter ?? 0, y.notionalBefore ?? 0) - Math.max(x.notionalAfter ?? 0, x.notionalBefore ?? 0));
}

// ---- who is "smart" -----------------------------------------------------------------------------------------------------------

export interface LeaderboardRow {
  address: string;
  displayName: string | null;
  accountValue: number;
  windows: Record<"day" | "week" | "month" | "allTime", { pnl: number; roi: number; vlm: number } | undefined>;
}

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
export const isPerpAddress = (s: string) => ADDRESS.test(s);

/** The public leaderboard file: `{ leaderboardRows: [{ ethAddress, accountValue, displayName, windowPerformances: [[name, {pnl, roi, vlm}], …] }] }`. */
export function parseLeaderboard(body: unknown): LeaderboardRow[] {
  const rows = obj(body)?.leaderboardRows;
  if (!Array.isArray(rows)) return [];
  const out: LeaderboardRow[] = [];
  for (const r of rows) {
    const o = obj(r);
    const address = typeof o?.ethAddress === "string" ? o.ethAddress.toLowerCase() : "";
    const accountValue = num(o?.accountValue);
    if (!o || !ADDRESS.test(address) || accountValue === null) continue;
    const windows: LeaderboardRow["windows"] = { day: undefined, week: undefined, month: undefined, allTime: undefined };
    for (const w of Array.isArray(o.windowPerformances) ? o.windowPerformances : []) {
      if (!Array.isArray(w) || typeof w[0] !== "string" || !(w[0] in windows)) continue;
      const m = obj(w[1]);
      const pnl = num(m?.pnl), roi = num(m?.roi), vlm = num(m?.vlm);
      if (pnl !== null && roi !== null && vlm !== null) windows[w[0] as keyof typeof windows] = { pnl, roi, vlm };
    }
    out.push({ address, displayName: typeof o.displayName === "string" && o.displayName.trim() ? o.displayName.replace(/[\p{Cc}\p{Cf}]/gu, " ").trim().slice(0, 40) : null, accountValue, windows });
  }
  return out;
}

export interface SmartCriteria {
  top: number;
  minAccountValue: number;
}
export const DEFAULT_SMART: SmartCriteria = { top: 30, minAccountValue: 250_000 };

export interface SmartPick {
  address: string;
  label: string | null;
  rank: number;
  accountValue: number;
  pnlMonth: number;
  pnlAllTime: number;
  roiMonth: number;
}

/**
 * The app's screen, not a prediction: accounts that are large enough to matter, profitable over the last month AND over all time,
 * with a positive month return, ranked by the month's profit. Recent profit says little about what comes next.
 */
export function selectSmartTraders(rows: readonly LeaderboardRow[], c: SmartCriteria = DEFAULT_SMART): SmartPick[] {
  return rows
    .filter((r) => r.accountValue >= c.minAccountValue && (r.windows.month?.pnl ?? 0) > 0 && (r.windows.month?.roi ?? 0) > 0 && (r.windows.allTime?.pnl ?? 0) > 0)
    .sort((a, b) => b.windows.month!.pnl - a.windows.month!.pnl)
    .slice(0, Math.max(1, Math.floor(c.top)))
    .map((r, i) => ({ address: r.address, label: r.displayName, rank: i + 1, accountValue: r.accountValue, pnlMonth: r.windows.month!.pnl, pnlAllTime: r.windows.allTime!.pnl, roiMonth: r.windows.month!.roi }));
}

// ---- the whole group ----------------------------------------------------------------------------------------------------------

export interface CoinBook {
  coin: string;
  longValue: number;
  shortValue: number;
  longTraders: number;
  shortTraders: number;
  /** Share of the notional that is long, 0-100. */
  longPct: number;
  unrealizedPnl: number;
}

/** How the followed traders are positioned per market, biggest first. */
export function aggregateByCoin(positions: readonly (PerpPosition & { address: string })[]): CoinBook[] {
  const by = new Map<string, CoinBook>();
  for (const p of positions) {
    const b = by.get(p.coin) ?? { coin: p.coin, longValue: 0, shortValue: 0, longTraders: 0, shortTraders: 0, longPct: 0, unrealizedPnl: 0 };
    if (p.side === "long") { b.longValue += p.positionValue; b.longTraders++; } else { b.shortValue += p.positionValue; b.shortTraders++; }
    b.unrealizedPnl += p.unrealizedPnl ?? 0;
    by.set(p.coin, b);
  }
  return [...by.values()]
    .map((b) => ({ ...b, longPct: b.longValue + b.shortValue > 0 ? Math.round((b.longValue / (b.longValue + b.shortValue)) * 1000) / 10 : 0 }))
    .sort((a, b) => b.longValue + b.shortValue - (a.longValue + a.shortValue));
}

// ---- stored shapes -------------------------------------------------------------------------------------------------------------

/** Where a trader's name came from: the user, the app (leaderboard name or a stored label), or "none" = the user removed it and it must not come back by itself. */
export type PerpLabelSource = "user" | "auto" | "none";

export interface PerpTrader {
  address: string;
  label: string | null;
  labelSource: PerpLabelSource | null;
  source: "leaderboard" | "manual";
  rank: number | null;
  accountValue: number | null;
  pnlMonth: number | null;
  pnlAllTime: number | null;
  roiMonth: number | null;
  active: boolean;
  addedAt: string;
  lastCheckedAt: string | null;
  lastError: string | null;
  /** The first reading of a trader is a starting point: it creates no "opened" events. */
  baselineDone: boolean;
}

export interface PerpStoredPosition extends PerpPosition {
  address: string;
  firstSeenAt: string;
  updatedAt: string;
}

export interface PerpEvent extends PerpChange {
  id: string;
  address: string;
  observedAt: string;
  notifiedAt: string | null;
}

export interface PerpHistoryPoint {
  address: string;
  observedAt: string;
  accountValue: number;
  totalNotional: number;
  marginUsed: number;
  positions: PerpPosition[];
}

export interface PerpRepository {
  listTraders(opts?: { activeOnly?: boolean }): Promise<PerpTrader[]>;
  /** Adds new traders and refreshes the figures of existing leaderboard ones. A name given here is automatic: it never replaces the user's name and never returns after the user removed it. */
  upsertTraders(traders: readonly Pick<PerpTrader, "address" | "label" | "source" | "rank" | "accountValue" | "pnlMonth" | "pnlAllTime" | "roiMonth">[], now: string): Promise<void>;
  setTraderActive(address: string, active: boolean): Promise<void>;
  setTraderLabel(address: string, label: string | null, source: PerpLabelSource): Promise<void>;
  removeTrader(address: string): Promise<void>;
  markChecked(address: string, o: { at: string; error: string | null; baselineDone: boolean; accountValue?: number | null }): Promise<void>;
  listPositions(address?: string): Promise<PerpStoredPosition[]>;
  /** Makes the stored positions of one trader equal to `positions`; keeps `firstSeenAt` of those that continue. */
  replacePositions(address: string, positions: readonly PerpPosition[], now: string): Promise<void>;
  addEvents(events: readonly Omit<PerpEvent, "id" | "notifiedAt">[]): Promise<PerpEvent[]>;
  listEvents(opts?: { address?: string; coin?: string; kind?: PerpEventKind; limit?: number }): Promise<PerpEvent[]>;
  markNotified(ids: readonly string[], at: string): Promise<void>;
  addHistory(point: PerpHistoryPoint): Promise<void>;
  listHistory(address: string, limit?: number): Promise<PerpHistoryPoint[]>;
}

export class MemoryPerpRepository implements PerpRepository {
  private traders = new Map<string, PerpTrader>();
  private positions = new Map<string, PerpStoredPosition>();
  private events: PerpEvent[] = [];
  private history: PerpHistoryPoint[] = [];
  private seq = 0;
  async listTraders(o: { activeOnly?: boolean } = {}) {
    return [...this.traders.values()].filter((t) => !o.activeOnly || t.active).sort((a, b) => (a.rank ?? 1e9) - (b.rank ?? 1e9) || a.addedAt.localeCompare(b.addedAt)).map((t) => ({ ...t }));
  }
  async upsertTraders(list: Parameters<PerpRepository["upsertTraders"]>[0], now: string) {
    for (const t of list) {
      const cur = this.traders.get(t.address);
      if (cur) {
        const give = !cur.label && cur.labelSource !== "none" && !!t.label;
        this.traders.set(t.address, { ...cur, rank: t.rank ?? cur.rank, accountValue: t.accountValue ?? cur.accountValue, pnlMonth: t.pnlMonth ?? cur.pnlMonth, pnlAllTime: t.pnlAllTime ?? cur.pnlAllTime, roiMonth: t.roiMonth ?? cur.roiMonth, label: give ? t.label : cur.label, labelSource: give ? "auto" : cur.labelSource });
      } else this.traders.set(t.address, { ...t, labelSource: t.label ? "auto" : null, active: true, addedAt: now, lastCheckedAt: null, lastError: null, baselineDone: false });
    }
  }
  async setTraderActive(address: string, active: boolean) { const t = this.traders.get(address); if (t) t.active = active; }
  async setTraderLabel(address: string, label: string | null, source: PerpLabelSource) { const t = this.traders.get(address); if (t) { t.label = label; t.labelSource = source; } }
  async removeTrader(address: string) {
    this.traders.delete(address);
    for (const k of [...this.positions.keys()]) if (k.startsWith(`${address}|`)) this.positions.delete(k);
    this.events = this.events.filter((e) => e.address !== address);
    this.history = this.history.filter((h) => h.address !== address);
  }
  async markChecked(address: string, o: { at: string; error: string | null; baselineDone: boolean; accountValue?: number | null }) {
    const t = this.traders.get(address);
    if (!t) return;
    t.lastCheckedAt = o.at; t.lastError = o.error; t.baselineDone = t.baselineDone || o.baselineDone;
    if (o.accountValue !== undefined && o.accountValue !== null) t.accountValue = o.accountValue;
  }
  async listPositions(address?: string) {
    return [...this.positions.values()].filter((p) => !address || p.address === address).map((p) => ({ ...p }));
  }
  async replacePositions(address: string, positions: readonly PerpPosition[], now: string) {
    const old = new Map([...this.positions.entries()].filter(([k]) => k.startsWith(`${address}|`)));
    for (const k of old.keys()) this.positions.delete(k);
    for (const p of positions) {
      const key = `${address}|${p.coin}`;
      const was = old.get(key);
      this.positions.set(key, { ...p, address, firstSeenAt: was && was.side === p.side ? was.firstSeenAt : now, updatedAt: now });
    }
  }
  async addEvents(events: readonly Omit<PerpEvent, "id" | "notifiedAt">[]) {
    const made = events.map((e) => ({ ...e, id: `ev${++this.seq}`, notifiedAt: null }));
    this.events.push(...made);
    return made.map((e) => ({ ...e }));
  }
  async listEvents(o: { address?: string; coin?: string; kind?: PerpEventKind; limit?: number } = {}) {
    return this.events.filter((e) => (!o.address || e.address === o.address) && (!o.coin || e.coin === o.coin) && (!o.kind || e.kind === o.kind))
      .sort((a, b) => b.observedAt.localeCompare(a.observedAt) || b.id.localeCompare(a.id)).slice(0, o.limit ?? 100).map((e) => ({ ...e }));
  }
  async markNotified(ids: readonly string[], at: string) { for (const e of this.events) if (ids.includes(e.id)) e.notifiedAt = at; }
  async addHistory(p: PerpHistoryPoint) { this.history.push(structuredClone(p)); }
  async listHistory(address: string, limit = 200) {
    return this.history.filter((h) => h.address === address).sort((a, b) => b.observedAt.localeCompare(a.observedAt)).slice(0, limit).map((h) => structuredClone(h));
  }
}

export function perpEventText(e: Pick<PerpChange, "kind" | "coin" | "sideBefore" | "sideAfter" | "notionalBefore" | "notionalAfter">): string {
  const usd = (n: number | null) => (n === null ? "—" : `$${new Intl.NumberFormat("en-US", { notation: n >= 1000 ? "compact" : "standard", maximumSignificantDigits: 3 }).format(n)}`);
  const side = e.sideAfter ?? e.sideBefore ?? "";
  switch (e.kind) {
    case "opened": return `${e.coin} ${side} ${usd(e.notionalAfter)}`;
    case "closed": return `${e.coin} ${side} ${usd(e.notionalBefore)}`;
    case "flipped": return `${e.coin} ${e.sideBefore}→${e.sideAfter} ${usd(e.notionalAfter)}`;
    default: return `${e.coin} ${side} ${usd(e.notionalBefore)}→${usd(e.notionalAfter)}`;
  }
}

// ---- entity cards (the portfolio view of one followed trader) ---------------------------------------------------------------------------

export interface PerpEntityCard {
  /** Stable key: the shared name (lower case) or the address of an unnamed trader. */
  key: string;
  /** The first address (the one the detail page opens). */
  address: string;
  addresses: string[];
  name: string | null;
  labelSource: PerpLabelSource | null;
  named: boolean;
  accountValue: number | null;
  totalNotional: number;
  unrealizedPnl: number;
  positions: (PerpPosition & { address: string; markPx: number | null })[];
  active: boolean;
}

/**
 * One card per name: traders the user gave the same name are ONE entity (a person or firm with several wallets); an unnamed trader is
 * a card of its own. Named cards first (by account value), then the others.
 */
export function perpEntityCards(traders: readonly PerpTrader[], positions: readonly (PerpPosition & { address: string })[]): PerpEntityCard[] {
  const byAddr = new Map<string, (PerpPosition & { address: string })[]>();
  for (const p of positions) byAddr.set(p.address, [...(byAddr.get(p.address) ?? []), p]);
  const groups = new Map<string, PerpTrader[]>();
  for (const t of traders) {
    const key = t.label ? t.label.trim().toLowerCase() : t.address;
    groups.set(key, [...(groups.get(key) ?? []), t]);
  }
  return [...groups.entries()]
    .map(([key, list]): PerpEntityCard => {
      const all = list.flatMap((t) => byAddr.get(t.address) ?? []).sort((a, b) => b.positionValue - a.positionValue);
      const values = list.map((t) => t.accountValue).filter((v): v is number => v !== null);
      const first = [...list].sort((a, b) => (b.accountValue ?? 0) - (a.accountValue ?? 0))[0]!;
      return {
        key, address: first.address, addresses: list.map((t) => t.address), name: first.label, labelSource: first.labelSource, named: !!first.label || list.some((t) => t.source === "manual"),
        accountValue: values.length ? values.reduce((n, v) => n + v, 0) : null, totalNotional: all.reduce((n, p) => n + p.positionValue, 0), unrealizedPnl: all.reduce((n, p) => n + (p.unrealizedPnl ?? 0), 0),
        positions: all.map((p) => ({ ...p, markPx: p.size > 0 ? p.positionValue / p.size : null })), active: list.some((t) => t.active),
      };
    })
    .sort((a, b) => Number(b.named) - Number(a.named) || (b.accountValue ?? 0) - (a.accountValue ?? 0));
}

/** Addresses typed or pasted in a box: separated by new lines, commas, semicolons or spaces; repeats removed; at most `max`. */
export function splitAddressList(text: string, max = 200): string[] {
  return [...new Set(text.split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean))].slice(0, max);
}
