import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = Record<string, any>;

function fail(error: { message: string } | null, what: string): asserts error is null {
  if (error) throw new Error(`${what}: ${error.message}`);
}

// ── Types ──

export interface PoolWatch {
  id: number;
  chain: string;
  token_address: string;
  token_symbol: string | null;
  token_name: string | null;
  active: boolean;
  added_at: string;
  notes: string | null;
}

export interface PoolDiscovery {
  id: number;
  watch_id: number;
  chain: string;
  dex_name: string;
  pool_address: string;
  pair_token: string | null;
  pair_symbol: string | null;
  pool_type: string;
  fee_tier: number | null;
  tvl_usd: number | null;
  reserve0: number | null;
  reserve1: number | null;
  price: number | null;
  price_deviation_pct: number | null;
  last_checked_at: string;
  discovered_at: string;
  is_main_pool: boolean;
}

export interface PoolEvent {
  id: number;
  pool_id: number;
  event_type: string;
  tx_hash: string | null;
  block_number: number | null;
  actor_address: string | null;
  amount_usd: number | null;
  tvl_before: number | null;
  tvl_after: number | null;
  tvl_change_pct: number | null;
  price_before: number | null;
  price_after: number | null;
  details: Record<string, any> | null;
  detected_at: string;
}

export interface PoolAlert {
  id: number;
  pool_id: number | null;
  watch_id: number | null;
  alert_type: string;
  severity: string;
  chain: string;
  token_address: string;
  pool_address: string | null;
  price_before: number | null;
  price_low: number | null;
  price_after: number | null;
  crash_pct: number | null;
  recovery_time_s: number | null;
  tvl_before: number | null;
  tvl_during: number | null;
  related_tx: string[] | null;
  beneficiary: string[] | null;
  details: Record<string, any> | null;
  acknowledged: boolean;
  detected_at: string;
}

export interface PoolMonitorStatus {
  instance_id: string;
  started_at: string;
  last_heartbeat: string;
  pools_watched: number;
  events_found: number;
  alerts_raised: number;
  status: string;
  error_message: string | null;
}

// ── Repository ──

export class SupabasePoolRepository {
  private db: SupabaseClient;

  constructor(url: string, serviceKey: string) {
    this.db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  }

  // Watches
  async listWatches(): Promise<PoolWatch[]> {
    const { data, error } = await this.db.from("pool_watches").select("*").order("added_at", { ascending: false }).limit(200);
    fail(error, "list pool watches");
    return (data ?? []) as PoolWatch[];
  }

  async addWatch(chain: string, tokenAddress: string, tokenSymbol?: string, tokenName?: string, notes?: string): Promise<PoolWatch> {
    const { data, error } = await this.db.from("pool_watches").insert({
      chain, token_address: tokenAddress.toLowerCase(), token_symbol: tokenSymbol, token_name: tokenName, notes,
    }).select().single();
    fail(error, "add pool watch");
    return data as PoolWatch;
  }

  async removeWatch(id: number): Promise<void> {
    const { error } = await this.db.from("pool_watches").delete().eq("id", id);
    fail(error, "remove pool watch");
  }

  async toggleWatch(id: number, active: boolean): Promise<void> {
    const { error } = await this.db.from("pool_watches").update({ active }).eq("id", id);
    fail(error, "toggle pool watch");
  }

  // Discoveries
  async listDiscoveriesForWatch(watchId: number): Promise<PoolDiscovery[]> {
    const { data, error } = await this.db.from("pool_discoveries").select("*").eq("watch_id", watchId).order("tvl_usd", { ascending: false }).limit(100);
    fail(error, "list pool discoveries");
    return (data ?? []) as PoolDiscovery[];
  }

  async listAllDiscoveries(): Promise<PoolDiscovery[]> {
    const { data, error } = await this.db.from("pool_discoveries").select("*").order("tvl_usd", { ascending: false }).limit(500);
    fail(error, "list all pool discoveries");
    return (data ?? []) as PoolDiscovery[];
  }

  // Events
  async listRecentEvents(limit = 50): Promise<PoolEvent[]> {
    const { data, error } = await this.db.from("pool_events").select("*").order("detected_at", { ascending: false }).limit(limit);
    fail(error, "list pool events");
    return (data ?? []) as PoolEvent[];
  }

  // Alerts
  async listAlerts(limit = 50): Promise<PoolAlert[]> {
    const { data, error } = await this.db.from("pool_alerts").select("*").order("detected_at", { ascending: false }).limit(limit);
    fail(error, "list pool alerts");
    return (data ?? []) as PoolAlert[];
  }

  async listUnacknowledgedAlerts(): Promise<PoolAlert[]> {
    const { data, error } = await this.db.from("pool_alerts").select("*").eq("acknowledged", false).order("detected_at", { ascending: false }).limit(100);
    fail(error, "list unack pool alerts");
    return (data ?? []) as PoolAlert[];
  }

  async acknowledgeAlert(id: number): Promise<void> {
    const { error } = await this.db.from("pool_alerts").update({ acknowledged: true }).eq("id", id);
    fail(error, "ack alert");
  }

  // Monitor status
  async getMonitorStatus(): Promise<PoolMonitorStatus[]> {
    const { data, error } = await this.db.from("pool_monitor_status").select("*").order("last_heartbeat", { ascending: false }).limit(5);
    fail(error, "get monitor status");
    return (data ?? []) as PoolMonitorStatus[];
  }

  // Stats
  async getStats(): Promise<{ watches: number; pools: number; events: number; alerts: number; unackAlerts: number }> {
    const [w, p, e, a, u] = await Promise.all([
      this.db.from("pool_watches").select("id", { count: "exact", head: true }).eq("active", true),
      this.db.from("pool_discoveries").select("id", { count: "exact", head: true }),
      this.db.from("pool_events").select("id", { count: "exact", head: true }),
      this.db.from("pool_alerts").select("id", { count: "exact", head: true }),
      this.db.from("pool_alerts").select("id", { count: "exact", head: true }).eq("acknowledged", false),
    ]);
    return {
      watches: w.count ?? 0,
      pools: p.count ?? 0,
      events: e.count ?? 0,
      alerts: a.count ?? 0,
      unackAlerts: u.count ?? 0,
    };
  }
}

// ── Demo Data ──

export function getDemoPoolData() {
  const now = new Date().toISOString();
  const watches: PoolWatch[] = [
    { id: 1, chain: "ethereum", token_address: "0x6982508145454ce325ddbe47a25d4ec3d2311933", token_symbol: "PEPE", token_name: "Pepe", active: true, added_at: now, notes: "Meme token monitor" },
    { id: 2, chain: "base", token_address: "0x532f27101965dd16442e59d40670faf5ebb142e4", token_symbol: "BRETT", token_name: "Brett", active: true, added_at: now, notes: "Base meme" },
    { id: 3, chain: "arbitrum", token_address: "0x912ce59144191c1204e64559fe8253a0e49e6548", token_symbol: "ARB", token_name: "Arbitrum", active: true, added_at: now, notes: null },
  ];

  const discoveries: PoolDiscovery[] = [
    { id: 1, watch_id: 1, chain: "ethereum", dex_name: "Uniswap V2", pool_address: "0xa43fe16908251ee70ef74718545e4fe6c5ccec9f", pair_token: "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2", pair_symbol: "WETH", pool_type: "amm", fee_tier: 0.003, tvl_usd: 42500000, reserve0: 2.3e15, reserve1: 850e18, price: 0.00000112, price_deviation_pct: 0, last_checked_at: now, discovered_at: now, is_main_pool: true },
    { id: 2, watch_id: 1, chain: "ethereum", dex_name: "Uniswap V3", pool_address: "0x11950d141ecb863f01007add7d1a342041227b58", pair_token: "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2", pair_symbol: "WETH", pool_type: "clmm", fee_tier: 0.01, tvl_usd: 18200000, reserve0: 0, reserve1: 0, price: 0.00000115, price_deviation_pct: 2.68, last_checked_at: now, discovered_at: now, is_main_pool: false },
    { id: 3, watch_id: 1, chain: "ethereum", dex_name: "SushiSwap V2", pool_address: "0xdeadbeef00000000000000000000000000000001", pair_token: "0xdac17f958d2ee523a2206206994597c13d831ec7", pair_symbol: "USDT", pool_type: "amm", fee_tier: 0.003, tvl_usd: 980000, reserve0: 1.1e15, reserve1: 490000e6, price: 0.00000108, price_deviation_pct: -3.57, last_checked_at: now, discovered_at: now, is_main_pool: false },
    { id: 4, watch_id: 2, chain: "base", dex_name: "Aerodrome", pool_address: "0xdeadbeef00000000000000000000000000000002", pair_token: "0x4200000000000000000000000000000000000006", pair_symbol: "WETH", pool_type: "amm", fee_tier: 0.003, tvl_usd: 5200000, reserve0: 1e14, reserve1: 200e18, price: 0.00245, price_deviation_pct: 0, last_checked_at: now, discovered_at: now, is_main_pool: true },
  ];

  const events: PoolEvent[] = [
    { id: 1, pool_id: 1, event_type: "tvl_drop", tx_hash: "0xabc123", block_number: 19200000, actor_address: "0x1234567890abcdef1234567890abcdef12345678", amount_usd: null, tvl_before: 45000000, tvl_after: 42500000, tvl_change_pct: -5.56, price_before: 0.00000115, price_after: 0.00000112, details: { reserve0_change_pct: -4.2, reserve1_change_pct: -6.1 }, detected_at: now },
    { id: 2, pool_id: 3, event_type: "tvl_drop", tx_hash: "0xdef456", block_number: 19199500, actor_address: "0xabcdefabcdefabcdefabcdefabcdefabcdefabcd", amount_usd: null, tvl_before: 1500000, tvl_after: 980000, tvl_change_pct: -34.67, price_before: 0.0000012, price_after: 0.00000108, details: null, detected_at: new Date(Date.now() - 3600000).toISOString() },
  ];

  const alerts: PoolAlert[] = [
    { id: 1, pool_id: 3, watch_id: 1, alert_type: "flash_crash", severity: "critical", chain: "ethereum", token_address: "0x6982508145454ce325ddbe47a25d4ec3d2311933", pool_address: "0xdeadbeef00000000000000000000000000000001", price_before: 0.0000012, price_low: 0.0000003, price_after: 0.00000108, crash_pct: -75, recovery_time_s: 180, tvl_before: 1500000, tvl_during: 200000, related_tx: ["0xaaa111", "0xbbb222"], beneficiary: ["0xattacker1234567890abcdef1234567890abcdef"], details: { dex: "SushiSwap V2", pair: "USDT" }, acknowledged: false, detected_at: new Date(Date.now() - 1800000).toISOString() },
    { id: 2, pool_id: 2, watch_id: 1, alert_type: "price_anomaly", severity: "medium", chain: "ethereum", token_address: "0x6982508145454ce325ddbe47a25d4ec3d2311933", pool_address: "0x11950d141ecb863f01007add7d1a342041227b58", price_before: 0.00000112, price_low: null, price_after: 0.00000115, crash_pct: 2.68, recovery_time_s: null, tvl_before: null, tvl_during: null, related_tx: null, beneficiary: null, details: { main_pool_dex: "Uniswap V2", deviant_pool_dex: "Uniswap V3" }, acknowledged: true, detected_at: new Date(Date.now() - 7200000).toISOString() },
  ];

  const monitorStatus: PoolMonitorStatus[] = [
    { instance_id: "pm-demo1234", started_at: new Date(Date.now() - 86400000).toISOString(), last_heartbeat: new Date(Date.now() - 30000).toISOString(), pools_watched: 3, events_found: 24, alerts_raised: 5, status: "running", error_message: null },
  ];

  const stats = { watches: 3, pools: 4, events: 24, alerts: 5, unackAlerts: 1 };

  return { watches, discoveries, events, alerts, monitorStatus, stats };
}
