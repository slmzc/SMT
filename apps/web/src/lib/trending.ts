import "server-only";
import {
  CHAINS, CHAIN_NAMES, MOMENTUM_WARNINGS, judgeMomentum, shortAddress, syntheticAddress, updateFeed,
  type Chain, type Detection, type Momentum, type PoolSnapshot,
} from "@smia/shared";
import { alertSettings } from "./alerts";
import { geckoPools } from "./geckoterminal";
import { translator } from "./lang";
import { logger } from "./logger";
import { getMarketSwitches } from "./market-switches";
import { getSnapshotRepository } from "./repository";
import { getRuntimeConfig } from "./runtime-settings";
import { sendTelegram } from "./telegram";

export type Judged = PoolSnapshot & { momentum: Momentum };
export interface Scan {
  chain: Chain;
  pools: Judged[];
  feed: Detection[];
  observedAt: string | null;
  demo: boolean;
  /** Why there is nothing, or less than expected. */
  problem: "off" | "unconfigured" | "unanswered" | null;
  /** False when the list of noticed tokens could not be kept. */
  saved: boolean;
}

const FEED = "feed";
const TTL_MS = 55_000;
const PER_ALERT_RUN = 3;
const cache = new Map<string, { at: number; value: Scan }>();

async function readFeed(chain: Chain): Promise<Detection[]> {
  const s = await (await getSnapshotRepository()).get("momentum", chain, FEED);
  const items = (s?.data as { items?: Detection[] } | undefined)?.items;
  return Array.isArray(items) ? items : [];
}
async function writeFeed(chain: Chain, items: Detection[]) {
  await (await getSnapshotRepository()).save({ kind: "momentum", chain, address: FEED, data: { items }, observedAt: new Date().toISOString() });
}

/** Invented pools so the page can be tried without live data. */
function demoPools(chain: Chain, now: Date): PoolSnapshot[] {
  const address = (i: number) => (chain === "solana" ? syntheticAddress(`trend-${i}`) : `0x${"abc"[i % 3]!.repeat(40)}`);
  const make = (i: number, symbol: string, c5: number, c1: number, m5: number, h1: number, liquidity: number): PoolSnapshot => ({
    chain, pool: `demo-pool-${i}`, token: address(i), symbol, name: "Synthetic demo token", logoUrl: null, priceUsd: 0.001 * (i + 1), marketCapUsd: 400_000, fdvUsd: 500_000,
    liquidityUsd: liquidity, createdAt: new Date(now.getTime() - 5 * 3_600_000).toISOString(),
    change: { m5: c5, h1: c1, h24: c1 }, volume: { m5, h1, h24: h1 * 3 },
    flow: { m5: { buys: 64, sells: 21, buyers: 48, sellers: 17 }, h1: { buys: 220, sells: 90, buyers: 130, sellers: 61 } },
  });
  return [make(0, "DEMO-UP", 11, 24, 18_000, 52_000, 85_000), make(1, "DEMO-RUN", 6, 180, 30_000, 400_000, 120_000), make(2, "DEMO-FADE", -14, 40, 9_000, 90_000, 22_000)];
}

/**
 * One look at a chain's public pool lists (one request per list, keyless), judged and added to the remembered list.
 * Answers are shared for a short while, so several open pages cost one request.
 */
export async function scanChain(chain: Chain, lists: readonly ("trending" | "new")[] = ["trending", "new"]): Promise<Scan> {
  const key = `${chain}:${lists.join("+")}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value;
  const cfg = await getRuntimeConfig();
  const demo = cfg.mode === "demo";
  const now = new Date();
  // A list that could not be read must not be written over.
  let readable = true;
  const old = await readFeed(chain).catch(() => {
    readable = false;
    return [] as Detection[];
  });
  const empty = (problem: Scan["problem"]): Scan => ({ chain, pools: [], feed: old, observedAt: null, demo, problem, saved: true });
  if (cfg.mode !== "demo" && cfg.mode !== "live") return empty("unconfigured");

  let found: PoolSnapshot[] = [];
  let failed = 0;
  if (demo) found = demoPools(chain, now);
  else {
    if (!(await getMarketSwitches()).geckoterminal) return empty("off");
    const answers = await Promise.all(lists.map((l) => geckoPools(chain, l).catch((e) => {
      logger.warn("trending: list unavailable", { chain, error: e instanceof Error ? e.message : "error" });
      failed++;
      return [] as PoolSnapshot[];
    })));
    if (failed === lists.length) return empty("unanswered");
    const byToken = new Map<string, PoolSnapshot>();
    for (const p of answers.flat()) if ((byToken.get(p.token)?.liquidityUsd ?? -1) < (p.liquidityUsd ?? 0)) byToken.set(p.token, p);
    found = [...byToken.values()];
  }

  const feed = updateFeed(old, found, now);
  let saved = readable;
  if (readable) await writeFeed(chain, feed).catch((e) => {
    saved = false;
    logger.warn("trending: list not stored", { error: e instanceof Error ? e.message : "error" });
  });
  const pools = found.map((p) => ({ ...p, momentum: judgeMomentum(p, now) })).sort((a, b) => b.momentum.strength - a.momentum.strength);
  const value: Scan = { chain, pools, feed, observedAt: now.toISOString(), demo, problem: failed ? "unanswered" : null, saved };
  if (!failed) cache.set(key, { at: Date.now(), value });
  return value;
}

const clean = (s: string) => s.replace(/[\p{Cc}\p{Cf}]/gu, " ").slice(0, 40);

/** Telegram, only when alerts AND trend alerts are both ON, for tokens noticed in the last quarter of an hour. */
async function sendTrendAlerts(scan: Scan, budget: number): Promise<number> {
  const settings = await alertSettings();
  if (!settings.enabled || !settings.trend || !settings.ready || scan.demo || !scan.saved) return 0;
  const t = translator(settings.lang);
  const feed = scan.feed.map((d) => ({ ...d }));
  let sent = 0;
  for (const d of feed) {
    if (sent >= budget) break;
    const p = scan.pools.find((x) => x.token === d.token);
    if (d.notifiedAt || !p || p.momentum.stage !== "starting" || Date.now() - Date.parse(d.firstSeenAt) > 15 * 60_000) continue;
    const text = [
      `🟢 ${t("STARTING TO MOVE")}: ${clean(d.symbol ?? shortAddress(d.token, 4, 4))} (${CHAIN_NAMES[scan.chain]})`,
      t("Last 5 minutes: price {change}%, {buyers} buyers, {sellers} sellers", { change: String(p.change.m5 ?? 0), buyers: p.flow.m5.buyers, sellers: p.flow.m5.sellers }),
      ...p.momentum.warnings.map((w) => `⚠️ ${t(MOMENTUM_WARNINGS[w])}`),
      d.token,
      t("Observed activity, not advice. It can reverse within minutes."),
    ].join("\n");
    if (!(await sendTelegram(text)).ok) continue;
    d.notifiedAt = new Date().toISOString();
    sent++;
  }
  if (sent) {
    scan.feed = feed;
    await writeFeed(scan.chain, feed).catch(() => logger.warn("trending: sent marks not stored"));
  }
  return sent;
}

/** The scheduler's pass: one trending list per chain (five requests, no provider quota). */
export async function runTrendScan(): Promise<{ read: number; starting: number; sent: number }> {
  const result = { read: 0, starting: 0, sent: 0 };
  for (const chain of CHAINS) {
    cache.delete(`${chain}:trending`);
    const scan = await scanChain(chain, ["trending"]);
    if (scan.problem) continue;
    result.read++;
    result.starting += scan.pools.filter((p) => p.momentum.stage === "starting").length;
    result.sent += await sendTrendAlerts(scan, PER_ALERT_RUN - result.sent);
  }
  return result;
}
