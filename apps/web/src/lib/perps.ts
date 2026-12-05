import "server-only";
import {
  DEFAULT_MIN_CHANGE_PCT, DEFAULT_MIN_NOTIONAL, DEFAULT_SMART, diffPositions, isPerpAddress, splitAddressList, parseLeaderboard, parsePerpAccount, perpEventText, selectSmartTraders,
  type PerpAccount, type PerpEvent, type PerpRepository, type PerpTrader,
} from "@smia/shared";
import { ALERTS_PERPS_KEY, alertSettings } from "./alerts";
import { translator } from "./lang";
import { logger } from "./logger";
import { savedNames } from "./holder-names";
import { getConfig, getPerpRepository } from "./repository";
import { getSettingValues } from "./runtime-settings";
import { sendTelegram } from "./telegram";

/** Public Hyperliquid data, no key. The leaderboard file is not in the official docs and may change or move. */
const INFO_URL = "https://api.hyperliquid.xyz/info";
const LEADERBOARD_URL = "https://stats-data.hyperliquid.xyz/Mainnet/leaderboard";
const PER_RUN = 60;
const PAUSE_MS = 120;
const MAX_LEADERBOARD_BYTES = 120_000_000;

/** Reads only; errors never include the address of the request. */
export async function readAccount(address: string, fetchImpl: typeof fetch = fetch): Promise<PerpAccount> {
  let res: Response;
  try {
    res = await fetchImpl(INFO_URL, { method: "POST", headers: { "content-type": "application/json" }, cache: "no-store", signal: AbortSignal.timeout(10_000), body: JSON.stringify({ type: "clearinghouseState", user: address }) });
  } catch {
    throw new Error("Hyperliquid could not be reached.");
  }
  if (res.status === 429) throw new Error("Hyperliquid is limiting requests right now (rate limit). It will be tried again at the next run.");
  if (!res.ok) throw new Error(`Hyperliquid answered ${res.status}.`);
  const parsed = parsePerpAccount(address, await res.json().catch(() => null));
  if (!parsed) throw new Error("Hyperliquid's answer was not an account.");
  return parsed;
}

/** Adds the best leaderboard traders by the app's screen. Existing traders keep their state; their figures are refreshed. */
export async function refreshLeaderboard(repo: PerpRepository, fetchImpl: typeof fetch = fetch): Promise<{ read: number; picked: number }> {
  const v = await getSettingValues();
  let body: unknown;
  try {
    const res = await fetchImpl(LEADERBOARD_URL, { cache: "no-store", signal: AbortSignal.timeout(90_000) });
    if (!res.ok) throw new Error(`The leaderboard answered ${res.status}.`);
    const size = Number(res.headers.get("content-length") ?? 0);
    if (size > MAX_LEADERBOARD_BYTES) throw new Error("The leaderboard file is larger than expected, so it was not read.");
    body = await res.json();
  } catch (e) {
    throw new Error(e instanceof Error && /^The leaderboard/.test(e.message) ? e.message : "The Hyperliquid leaderboard could not be read.");
  }
  const rows = parseLeaderboard(body);
  const picks = selectSmartTraders(rows, { top: v.perpTraders ?? DEFAULT_SMART.top, minAccountValue: v.perpMinAccount ?? DEFAULT_SMART.minAccountValue });
  await repo.upsertTraders(picks.map((p) => ({ address: p.address, label: p.label, source: "leaderboard" as const, rank: p.rank, accountValue: p.accountValue, pnlMonth: p.pnlMonth, pnlAllTime: p.pnlAllTime, roiMonth: p.roiMonth })), new Date().toISOString());
  return { read: rows.length, picked: picks.length };
}

/** A wallet that is already followed (for example from the leaderboard) is not added a second time: it keeps its place and gets the user's name. */
export async function addManualTrader(address: string, label: string | null): Promise<{ existed: boolean }> {
  const a = address.trim().toLowerCase();
  if (!isPerpAddress(a)) throw new Error("That is not a wallet address (0x followed by 40 letters or digits).");
  const clean = label?.replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim().slice(0, 40) || null;
  const repo = getPerpRepository();
  const existed = (await repo.listTraders()).some((t) => t.address === a);
  await repo.upsertTraders([{ address: a, label: clean, source: "manual", rank: null, accountValue: null, pnlMonth: null, pnlAllTime: null, roiMonth: null }], new Date().toISOString());
  if (clean) await repo.setTraderLabel(a, clean, "user");
  if (existed) await repo.setTraderActive(a, true);
  return { existed };
}

/** Names the app already holds for these wallets (stored labels on the EVM networks, built-in entities). Only fills traders that have no name and whose name the user did not remove. */
export async function autoNameTraders(repo: PerpRepository): Promise<number> {
  const bare = (await repo.listTraders()).filter((t) => !t.label && t.labelSource !== "none");
  if (!bare.length) return 0;
  let named = 0;
  const left = new Set(bare.map((t) => t.address));
  for (const chain of ["ethereum", "base", "bnb"] as const) {
    if (!left.size) break;
    const names = await savedNames(chain, [...left]);
    for (const [address, n] of names) {
      const clean = n.label.replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim().slice(0, 40);
      const trader = bare.find((t) => t.address === address.toLowerCase());
      if (!clean || !trader) continue;
      await repo.setTraderLabel(trader.address, clean, "auto");
      left.delete(trader.address);
      named++;
    }
  }
  return named;
}

export interface AddManyResult { added: number; existed: number; invalid: string[] }

/** Several wallets of one person or firm at once: one name for all of them, so they appear as one entity. */
export async function addManualTraders(text: string, label: string): Promise<AddManyResult> {
  const name = label.replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim().slice(0, 40);
  if (!name) throw new Error("Give the wallets a name (whose they are).");
  const list = splitAddressList(text);
  if (!list.length) throw new Error("Paste at least one wallet address.");
  const out: AddManyResult = { added: 0, existed: 0, invalid: [] };
  const repo = getPerpRepository();
  const have = new Set((await repo.listTraders()).map((t) => t.address));
  for (const raw of list) {
    const a = raw.toLowerCase();
    if (!isPerpAddress(a)) { out.invalid.push(raw.slice(0, 20)); continue; }
    if (have.has(a)) out.existed++; else out.added++;
    await addManualTrader(a, name);
  }
  return out;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface ScanResult { checked: number; failed: number; events: number; sent: number; refreshed: boolean; problem?: string }

/** One pass: read each followed trader, tell what changed since the last reading, store everything, and message when switched on. */
export async function runPerpScan(opts: { fetchImpl?: typeof fetch; limit?: number } = {}): Promise<ScanResult> {
  const repo = getPerpRepository();
  const out: ScanResult = { checked: 0, failed: 0, events: 0, sent: 0, refreshed: false };
  const v = await getSettingValues();
  let traders = await repo.listTraders({ activeOnly: true });
  if (!traders.some((t) => t.source === "leaderboard")) {
    try {
      await refreshLeaderboard(repo, opts.fetchImpl);
      out.refreshed = true;
      traders = await repo.listTraders({ activeOnly: true });
    } catch (e) {
      out.problem = e instanceof Error ? e.message : "The leaderboard could not be read.";
    }
  }
  try { if (await autoNameTraders(repo)) traders = await repo.listTraders({ activeOnly: true }); } catch { logger.warn("perps: stored names not applied"); }
  const due = [...traders].sort((a, b) => (a.lastCheckedAt ?? "").localeCompare(b.lastCheckedAt ?? "")).slice(0, opts.limit ?? PER_RUN);
  const diffOpts = { minNotional: v.perpMinPosition ?? DEFAULT_MIN_NOTIONAL, minChangePct: v.perpMinChangePct ?? DEFAULT_MIN_CHANGE_PCT };
  const fresh: PerpEvent[] = [];
  for (const t of due) {
    const at = new Date().toISOString();
    try {
      const account = await readAccount(t.address, opts.fetchImpl);
      const before = await repo.listPositions(t.address);
      const changes = t.baselineDone ? diffPositions(before, account.positions, diffOpts) : [];
      if (changes.length) fresh.push(...(await repo.addEvents(changes.map((c) => ({ ...c, address: t.address, observedAt: at })))));
      await repo.replacePositions(t.address, account.positions, at);
      await repo.addHistory({ address: t.address, observedAt: at, accountValue: account.accountValue, totalNotional: account.totalNotional, marginUsed: account.marginUsed, positions: account.positions });
      await repo.markChecked(t.address, { at, error: null, baselineDone: true, accountValue: account.accountValue });
      out.checked++;
      out.events += changes.length;
    } catch (e) {
      out.failed++;
      await repo.markChecked(t.address, { at, error: e instanceof Error ? e.message.slice(0, 200) : "Reading failed.", baselineDone: false }).catch(() => undefined);
      logger.warn("perps: a trader could not be read", { error: e instanceof Error ? e.name : "error" });
    }
    await sleep(PAUSE_MS);
  }
  out.sent = await sendPerpAlerts(repo, fresh, traders);
  return out;
}

const clean = (s: string) => s.replace(/[\p{Cc}\p{Cf}]/gu, " ").slice(0, 40);

/** Telegram, only when alerts AND top position alerts are both ON. One message per run, at most 8 lines. */
async function sendPerpAlerts(repo: PerpRepository, events: readonly PerpEvent[], traders: readonly PerpTrader[]): Promise<number> {
  if (!events.length) return 0;
  const s = await alertSettings();
  const on = (await getSettingValues())[ALERTS_PERPS_KEY] === 1;
  if (!s.enabled || !on || !s.ready || getConfig().mode !== "live") return 0;
  const t = translator(s.lang);
  const name = new Map(traders.map((x) => [x.address, x.label ?? `${x.address.slice(0, 6)}…${x.address.slice(-4)}`]));
  const KIND: Record<PerpEvent["kind"], string> = { opened: "OPENED", closed: "CLOSED", increased: "INCREASED", reduced: "REDUCED", flipped: "FLIPPED", leverage: "LEVERAGE CHANGED" };
  const shown = events.slice(0, 8);
  const lines = shown.map((e) => `${e.kind === "closed" ? "⚪" : e.sideAfter === "long" ? "🟢" : "🔴"} ${clean(name.get(e.address) ?? e.address)}: ${t(KIND[e.kind])} ${perpEventText(e)}${e.nearLiquidation ? ` ⚠️ ${t("was near liquidation")}` : ""}`);
  const text = [`${t("Top position holders changed")} (${events.length})`, ...lines, events.length > shown.length ? `+${events.length - shown.length}` : "", t("Observed from public data at the time of the check. Not advice.")].filter(Boolean).join("\n");
  if (!(await sendTelegram(text)).ok) return 0;
  await repo.markNotified(events.map((e) => e.id), new Date().toISOString());
  return events.length;
}

/** Demo mode: clearly synthetic traders so the page can be tried without the network. */
export async function seedDemoPerps(repo: PerpRepository): Promise<void> {
  if ((await repo.listTraders()).length) return;
  const now = new Date();
  const iso = (m: number) => new Date(now.getTime() - m * 60_000).toISOString();
  const a1 = `0x${"d1".repeat(20)}`, a2 = `0x${"d2".repeat(20)}`, a3 = `0x${"d3".repeat(20)}`;
  await repo.upsertTraders([
    { address: a1, label: "Synthetic trader A", source: "leaderboard", rank: 1, accountValue: 4_200_000, pnlMonth: 900_000, pnlAllTime: 3_100_000, roiMonth: 0.27 },
    { address: a2, label: "Synthetic trader B", source: "leaderboard", rank: 2, accountValue: 1_800_000, pnlMonth: 450_000, pnlAllTime: 1_200_000, roiMonth: 0.33 },
    { address: a3, label: null, source: "manual", rank: null, accountValue: 600_000, pnlMonth: null, pnlAllTime: null, roiMonth: null },
  ], iso(300));
  const P = (coin: string, side: "long" | "short", size: number, value: number, lev: number, pnl: number) => ({ coin, side, size, entryPx: value / size, positionValue: value, unrealizedPnl: pnl, roe: pnl / (value / lev), leverageType: "cross" as const, leverage: lev, liquidationPx: null, marginUsed: value / lev });
  await repo.setTraderLabel(a3, "My friend (synthetic)", "user");
  await repo.replacePositions(a1, [P("BTC", "long", 25, 2_500_000, 5, 120_000), P("ETH", "short", 400, 1_200_000, 3, -30_000)], iso(200));
  await repo.replacePositions(a2, [P("HYPE", "long", 30_000, 900_000, 4, 80_000), P("BTC", "short", 6, 600_000, 10, 15_000)], iso(90));
  await repo.replacePositions(a3, [P("SOL", "long", 3000, 450_000, 5, 12_000)], iso(30));
  for (const a of [a1, a2, a3]) await repo.markChecked(a, { at: iso(5), error: null, baselineDone: true });
  await repo.addEvents([
    { address: a1, coin: "BTC", kind: "increased", sideBefore: "long", sideAfter: "long", sizeBefore: 15, sizeAfter: 25, notionalBefore: 1_500_000, notionalAfter: 2_500_000, entryBefore: 60_000, entryAfter: 100_000, leverageBefore: 5, leverageAfter: 5, lastUnrealizedPnl: null, nearLiquidation: false, observedAt: iso(120) },
    { address: a2, coin: "ETH", kind: "closed", sideBefore: "long", sideAfter: null, sizeBefore: 200, sizeAfter: null, notionalBefore: 600_000, notionalAfter: null, entryBefore: 3000, entryAfter: null, leverageBefore: 4, leverageAfter: null, lastUnrealizedPnl: 45_000, nearLiquidation: false, observedAt: iso(60) },
    { address: a3, coin: "SOL", kind: "opened", sideBefore: null, sideAfter: "long", sizeBefore: null, sizeAfter: 3000, notionalBefore: null, notionalAfter: 450_000, entryBefore: null, entryAfter: 150, leverageBefore: null, leverageAfter: 5, lastUnrealizedPnl: null, nearLiquidation: false, observedAt: iso(30) },
  ]);
}
