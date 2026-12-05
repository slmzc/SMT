import "server-only";
import {
  RADAR_WINDOWS, alertText, buildSellRadar, dueHorizons, newSignals, shortAddress,
  type RadarSignal, type TokenMove,
} from "@smia/shared";
import { loadBuyRadar } from "./buy-radar";
import { translator, warningText, type Lang, type T } from "./lang";
import { logger } from "./logger";
import { getQuotes } from "./market";
import { MOVE_SOURCE } from "./move-source";
import { getRepository, getSignalLogRepository } from "./repository";
import { getRiskViews } from "./risk";
import { getSettingValues } from "./runtime-settings";
import { sendTelegram, telegramReady } from "./telegram";
import { getTokenNames } from "./token-names";

/** The switch is stored with the settings (and their history). Absent means OFF. */
export const ALERTS_KEY = "alertsEnabled";
/** Present (1) = messages in Tamil. Webhooks and ticks have no browser, so this is stored, not read from the page. */
export const ALERTS_TAMIL_KEY = "alertsTamil";
/** Present (1) = also message when a token starts to move. Needs the main switch too. Absent means OFF. */
export const ALERTS_TREND_KEY = "alertsTrend";
/** Present (1) = also message when followed top-trader traders open, close or change a perpetual position. Needs the main switch too. Absent means OFF. */
export const ALERTS_PERPS_KEY = "alertsPerps";
/** Present (1) = also message when a followed Bitcoin wallet receives or sends at least the set amount. Needs the main switch too. Absent means OFF. */
export const ALERTS_BTC_KEY = "alertsBitcoin";
const PER_RUN = 5;
const MEASURE_PER_RUN = 30;

export async function alertSettings() {
  const v = await getSettingValues();
  return { enabled: v[ALERTS_KEY] === 1, minBuyers: v.alertMinBuyers ?? 2, minSellers: v.alertMinSellers ?? 1, skipBots: (v.alertSkipBots ?? 1) === 1, ready: telegramReady(), trend: v[ALERTS_TREND_KEY] === 1, lang: (v[ALERTS_TAMIL_KEY] === 1 ? "ta" : "en") as Lang };
}

/** "When did this last happen" marks for the status card. Never fails the caller. */
export async function beat(name: "monitor" | "webhook" | "cron", note: string | null = null): Promise<void> {
  try {
    await (await getSignalLogRepository()).beat(name, new Date().toISOString(), note);
  } catch (e) {
    logger.warn("heartbeat not saved", { error: e instanceof Error ? e.message : String(e) });
  }
}

/** Reads the price for every signal whose 1h / 24h / 7d moment has come. */
async function measure(signals: readonly RadarSignal[], now: Date): Promise<number> {
  const repo = await getSignalLogRepository();
  const due = signals.filter((s) => s.priceUsd !== null).map((s) => ({ s, h: dueHorizons(s, now) })).filter((x) => x.h.length);
  const quotes = await getQuotes(due.filter((x) => x.h.some((h) => !h.late)).map((x) => x.s.mint), MEASURE_PER_RUN);
  let done = 0;
  // Oldest first, a bounded number of writes per run.
  for (const { s, h } of due.reverse().slice(0, 100)) {
    const outcomes = { ...s.outcomes };
    let changed = false;
    for (const { horizon, late } of h) {
      const price = late ? null : (quotes.get(s.mint)?.priceUsd ?? null);
      // No price yet: try again until the grace time of this horizon has passed.
      if (!late && price === null) continue;
      outcomes[horizon] = { status: price === null ? "missed" : "ok", priceUsd: price, at: now.toISOString() };
      changed = true;
      done++;
    }
    if (changed) await repo.saveOutcomes(s.id, outcomes);
  }
  return done;
}

const wanted = (kind: "buy" | "sell", independent: number, s: Awaited<ReturnType<typeof alertSettings>>) =>
  kind === "buy" ? independent >= s.minBuyers : s.minSellers > 0 && independent >= s.minSellers;

async function walletNames(addresses: readonly string[]) {
  const lookup = await (await getRepository()).lookupWallets("solana", [...new Set(addresses)]);
  return (a: string) => lookup.get(a)?.displayLabel ?? shortAddress(a, 4, 4);
}

/**
 * Records what the radar shows now, sends it when alerts are ON, and measures older signals. Recording and measuring happen
 * whether alerts are on or off. Only signals first seen in this run are sent, so switching alerts on sends no backlog.
 */
export async function processSignals(): Promise<{ recorded: number; sent: number; measured: number }> {
  const result = { recorded: 0, sent: 0, measured: 0 };
  try {
    const now = new Date();
    const repo = await getSignalLogRepository();
    const settings = await alertSettings();
    const [data, existing] = await Promise.all([loadBuyRadar("6h", { hideBots: settings.skipBots }), repo.list(1000)]);
    const sells = buildSellRadar(data.events, { now, windowMinutes: RADAR_WINDOWS["6h"], clusterOf: data.clusterOf, limit: 50 });
    const drafts = newSignals(data.tokens, sells, existing, now).slice(0, 10);
    if (drafts.length) {
      const mints = drafts.map((d) => d.mint);
      const [quotes, names, nameOf] = await Promise.all([getQuotes(mints), getTokenNames(mints), walletNames(drafts.flatMap((d) => d.wallets))]);
      const sendable = settings.enabled && settings.ready && !data.synthetic;
      const risks = sendable ? await getRiskViews(drafts.filter((d) => d.kind === "buy" && wanted(d.kind, d.independent, settings)).map((d) => d.mint), PER_RUN) : new Map();
      for (const d of drafts) {
        const q = quotes.get(d.mint);
        // The unique key makes two runs at once record, and send, a signal only once.
        const saved = await repo.add({ ...d, createdAt: now.toISOString(), priceUsd: q?.priceUsd ?? null, marketCapUsd: q?.marketCapUsd ?? null, outcomes: {}, notifiedAt: null, isSynthetic: data.synthetic });
        if (!saved) continue;
        result.recorded++;
        if (!sendable || result.sent >= PER_RUN || !wanted(d.kind, d.independent, settings)) continue;
        const sent = await sendTelegram(alertText({
          kind: d.kind, mint: d.mint, symbol: names.get(d.mint)?.symbol ?? shortAddress(d.mint, 4, 4), independent: d.independent,
          wallets: d.wallets.map(nameOf), marketCapUsd: saved.marketCapUsd, lang: settings.lang,
          warnings: (risks.get(d.mint)?.warnings ?? []).map((w: string) => warningText(translator(settings.lang), w)),
        }));
        if (sent.ok) {
          await repo.markNotified(saved.id, new Date().toISOString());
          result.sent++;
        }
      }
    }
    result.measured = await measure(existing, now);
  } catch (e) {
    // Alerts must never break monitoring.
    logger.warn("signal processing failed", { error: e instanceof Error ? e.message : String(e) });
  }
  return result;
}

const moveText = (t: T, symbol: string, from: string, to: string, mint: string) =>
  [`🟠 ${t("TOKEN MOVED")}: ${symbol}`, t("{from} sent it to {to}", { from, to }), t("Not a sale yet; it may be sold from the new wallet."), mint].join("\n");

/** A followed wallet sent a token elsewhere: store it, and say so when alerts are on. */
export async function recordMoves(moves: readonly TokenMove[]): Promise<void> {
  if (!moves.length) return;
  try {
    const repo = await getRepository();
    const settings = await alertSettings();
    let sent = 0;
    for (const m of moves) {
      const r = await repo.ingestDiscovery({
        chain: "solana", address: m.from, source: MOVE_SOURCE, reason: "Sent a token to another address", dedupeKey: `${MOVE_SOURCE}|${m.signature}|${m.mint}|${m.to}`,
        seenAt: m.at, metadata: { mint: m.mint, to: m.to, amount: m.amount }, isSynthetic: false,
      });
      const recent = Date.now() - Date.parse(m.at) < 60 * 60_000;
      if (!r.eventAdded || !recent || !settings.enabled || !settings.ready || settings.minSellers === 0 || sent >= PER_RUN) continue;
      const names = await getTokenNames([m.mint]);
      const nameOf = await walletNames([m.from, m.to]);
      const symbol = (names.get(m.mint)?.symbol ?? shortAddress(m.mint, 4, 4)).replace(/[\p{Cc}\p{Cf}]/gu, " ").slice(0, 40);
      if ((await sendTelegram(moveText(translator(settings.lang), symbol, nameOf(m.from).replace(/[\p{Cc}\p{Cf}]/gu, " "), m.to, m.mint))).ok) sent++;
    }
  } catch (e) {
    logger.warn("token moves not recorded", { error: e instanceof Error ? e.message : String(e) });
  }
}

export interface HealthView {
  paused: boolean; lastCheck: string | null; lastCron: string | null; lastWebhook: string | null;
  cronReady: boolean; webhookReady: boolean; used: number; cap: number; alerts: Awaited<ReturnType<typeof alertSettings>>; storage: boolean; live: boolean;
}

