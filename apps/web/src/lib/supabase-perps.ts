import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { PerpLabelSource, PerpEvent, PerpEventKind, PerpHistoryPoint, PerpPosition, PerpRepository, PerpStoredPosition, PerpTrader } from "@smia/shared";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const n = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

const trader = (r: Row): PerpTrader => ({
  address: r.address, label: r.label, labelSource: r.label_source ?? null, source: r.source, rank: r.rank, accountValue: n(r.account_value), pnlMonth: n(r.pnl_month), pnlAllTime: n(r.pnl_all_time),
  roiMonth: n(r.roi_month), active: r.active, addedAt: r.added_at, lastCheckedAt: r.last_checked_at, lastError: r.last_error, baselineDone: r.baseline_done,
});
const position = (r: Row): PerpStoredPosition => ({
  address: r.address, coin: r.coin, side: r.side, size: Number(r.size), entryPx: n(r.entry_px), positionValue: Number(r.position_value), unrealizedPnl: n(r.unrealized_pnl),
  roe: n(r.roe), leverageType: r.leverage_type, leverage: n(r.leverage), liquidationPx: n(r.liquidation_px), marginUsed: n(r.margin_used), firstSeenAt: r.first_seen_at, updatedAt: r.updated_at,
});
const event = (r: Row): PerpEvent => ({
  id: String(r.id), address: r.address, coin: r.coin, kind: r.kind, sideBefore: r.side_before, sideAfter: r.side_after, sizeBefore: n(r.size_before), sizeAfter: n(r.size_after),
  notionalBefore: n(r.notional_before), notionalAfter: n(r.notional_after), entryBefore: n(r.entry_before), entryAfter: n(r.entry_after), leverageBefore: n(r.leverage_before),
  leverageAfter: n(r.leverage_after), lastUnrealizedPnl: n(r.last_unrealized_pnl), nearLiquidation: !!r.near_liquidation, observedAt: r.observed_at, notifiedAt: r.notified_at,
});

/** Supabase adapter for migration 0040. Unverified against a live project (the SQL is tested on PGlite). */
export class SupabasePerpRepository implements PerpRepository {
  private db: SupabaseClient;
  constructor(url: string, serviceKey: string) {
    this.db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  }
  private check(what: string, error: { message: string } | null) {
    if (error) throw new Error(`${what}: ${error.message}`);
  }
  async listTraders(o: { activeOnly?: boolean } = {}) {
    let q = this.db.from("perp_traders").select("*").order("rank", { ascending: true, nullsFirst: false }).order("added_at");
    if (o.activeOnly) q = q.eq("active", true);
    const { data, error } = await q.limit(1000);
    this.check("read perp_traders", error);
    return (data as Row[]).map(trader);
  }
  async upsertTraders(list: Parameters<PerpRepository["upsertTraders"]>[0], now: string) {
    if (!list.length) return;
    const existing = new Map((await this.listTraders()).map((t) => [t.address, t]));
    const rows = list.map((t) => {
      const cur = existing.get(t.address);
      const give = !cur?.label && cur?.labelSource !== "none" && !!t.label;
      return {
        address: t.address, source: cur?.source ?? t.source, label: give ? t.label : (cur?.label ?? null), label_source: give ? "auto" : (cur?.labelSource ?? (t.label && !cur ? "auto" : null)), rank: t.rank ?? cur?.rank ?? null, account_value: t.accountValue ?? cur?.accountValue ?? null,
        pnl_month: t.pnlMonth ?? cur?.pnlMonth ?? null, pnl_all_time: t.pnlAllTime ?? cur?.pnlAllTime ?? null, roi_month: t.roiMonth ?? cur?.roiMonth ?? null,
        ...(cur ? {} : { active: true, added_at: now }),
      };
    });
    const { error } = await this.db.from("perp_traders").upsert(rows, { onConflict: "address" });
    this.check("save perp_traders", error);
  }
  async setTraderActive(address: string, active: boolean) {
    this.check("update perp_traders", (await this.db.from("perp_traders").update({ active }).eq("address", address)).error);
  }
  async setTraderLabel(address: string, label: string | null, source: PerpLabelSource) {
    this.check("update perp_traders", (await this.db.from("perp_traders").update({ label, label_source: source }).eq("address", address)).error);
  }
  async removeTrader(address: string) {
    this.check("delete perp_traders", (await this.db.from("perp_traders").delete().eq("address", address)).error);
  }
  async markChecked(address: string, o: { at: string; error: string | null; baselineDone: boolean; accountValue?: number | null }) {
    const patch: Row = { last_checked_at: o.at, last_error: o.error };
    if (o.baselineDone) patch.baseline_done = true;
    if (o.accountValue !== undefined && o.accountValue !== null) patch.account_value = o.accountValue;
    this.check("update perp_traders", (await this.db.from("perp_traders").update(patch).eq("address", address)).error);
  }
  async listPositions(address?: string) {
    let q = this.db.from("perp_positions").select("*");
    if (address) q = q.eq("address", address);
    const { data, error } = await q.limit(10000);
    this.check("read perp_positions", error);
    return (data as Row[]).map(position);
  }
  async replacePositions(address: string, positions: readonly PerpPosition[], now: string) {
    const old = new Map((await this.listPositions(address)).map((p) => [p.coin, p]));
    const rows = positions.map((p) => {
      const was = old.get(p.coin);
      return {
        address, coin: p.coin, side: p.side, size: p.size, entry_px: p.entryPx, position_value: p.positionValue, unrealized_pnl: p.unrealizedPnl, roe: p.roe, leverage_type: p.leverageType,
        leverage: p.leverage, liquidation_px: p.liquidationPx, margin_used: p.marginUsed, first_seen_at: was && was.side === p.side ? was.firstSeenAt : now, updated_at: now,
      };
    });
    const gone = [...old.keys()].filter((c) => !positions.some((p) => p.coin === c));
    if (gone.length) this.check("delete perp_positions", (await this.db.from("perp_positions").delete().eq("address", address).in("coin", gone)).error);
    if (rows.length) this.check("save perp_positions", (await this.db.from("perp_positions").upsert(rows, { onConflict: "address,coin" })).error);
  }
  async addEvents(events: readonly Omit<PerpEvent, "id" | "notifiedAt">[]) {
    if (!events.length) return [];
    const rows = events.map((e) => ({
      address: e.address, coin: e.coin, kind: e.kind, side_before: e.sideBefore, side_after: e.sideAfter, size_before: e.sizeBefore, size_after: e.sizeAfter, notional_before: e.notionalBefore,
      notional_after: e.notionalAfter, entry_before: e.entryBefore, entry_after: e.entryAfter, leverage_before: e.leverageBefore, leverage_after: e.leverageAfter,
      last_unrealized_pnl: e.lastUnrealizedPnl, near_liquidation: e.nearLiquidation, observed_at: e.observedAt,
    }));
    const { data, error } = await this.db.from("perp_events").insert(rows).select("*");
    this.check("save perp_events", error);
    return (data as Row[]).map(event);
  }
  async listEvents(o: { address?: string; coin?: string; kind?: PerpEventKind; limit?: number } = {}) {
    let q = this.db.from("perp_events").select("*").order("observed_at", { ascending: false }).order("id", { ascending: false });
    if (o.address) q = q.eq("address", o.address);
    if (o.coin) q = q.eq("coin", o.coin);
    if (o.kind) q = q.eq("kind", o.kind);
    const { data, error } = await q.limit(o.limit ?? 100);
    this.check("read perp_events", error);
    return (data as Row[]).map(event);
  }
  async markNotified(ids: readonly string[], at: string) {
    if (!ids.length) return;
    this.check("update perp_events", (await this.db.from("perp_events").update({ notified_at: at }).in("id", ids.map(Number))).error);
  }
  async addHistory(p: PerpHistoryPoint) {
    this.check("save perp_history", (await this.db.from("perp_history").upsert({ address: p.address, observed_at: p.observedAt, account_value: p.accountValue, total_notional: p.totalNotional, margin_used: p.marginUsed, positions: p.positions }, { onConflict: "address,observed_at" })).error);
  }
  async listHistory(address: string, limit = 200) {
    const { data, error } = await this.db.from("perp_history").select("*").eq("address", address).order("observed_at", { ascending: false }).limit(limit);
    this.check("read perp_history", error);
    return (data as Row[]).map((r): PerpHistoryPoint => ({ address: r.address, observedAt: r.observed_at, accountValue: Number(r.account_value), totalNotional: Number(r.total_notional), marginUsed: Number(r.margin_used), positions: r.positions }));
  }
}
