import "server-only";
import { EVM_CHAINS, NATIVE_SYMBOL, shortAddress, type EvmChain, type Trade, type WalletDetail } from "@smia/shared";
import { alertSettings } from "./alerts";
import { refreshEvmWallet } from "./evm-history";
import { logger } from "./logger";
import { getRepository } from "./repository";
import { getRuntimeConfig } from "./runtime-settings";
import { sendTelegram } from "./telegram";

const PER_RUN = 3;
const FRESH_MS = 24 * 3_600_000;

export async function monitoredEvmWallets(): Promise<WalletDetail[]> {
  const repo = await getRepository();
  const out: WalletDetail[] = [];
  for (const chain of EVM_CHAINS) {
    for (const w of (await repo.listWallets({ chain, monitored: true, status: "active", pageSize: 100 })).items) {
      const detail = await repo.getWallet(w.id);
      if (detail && !detail.isSynthetic) out.push(detail);
    }
  }
  return out;
}

const lastRead = (w: WalletDetail) => w.metricsSnapshots.find((s) => s.source === "alchemy")?.capturedAt ?? "";

/** How many other followed wallets on the same chain bought the same tokens in the last day (from stored trades). */
async function othersBuying(repo: Awaited<ReturnType<typeof getRepository>>, w: WalletDetail, fresh: readonly Trade[]): Promise<string> {
  const bought = new Set(fresh.filter((t) => t.side === "buy").map((t) => t.tokenMint));
  if (!bought.size) return "";
  const count = new Map<string, number>();
  for (const other of (await monitoredEvmWallets()).filter((o) => o.chain === w.chain && o.id !== w.id)) {
    const mine = (await repo.listTrades(other.id, 200)).filter((t) => t.side === "buy" && bought.has(t.tokenMint) && Date.now() - Date.parse(t.blockTime) < FRESH_MS);
    for (const mint of new Set(mine.map((t) => t.tokenMint))) count.set(mint, (count.get(mint) ?? 0) + 1);
  }
  return [...count].map(([mint, n]) => `Also bought by ${n} other followed wallet(s) in 24h: ${mint}\n`).join("");
}

let running = false;

/**
 * Reads the monitored EVM wallets that were checked longest ago. A wallet's first read sends nothing (no backlog); a
 * trade is announced only when alerts are ON and it is under a day old.
 */
export async function runEvmMonitor(limited: boolean): Promise<{ checked: number; newTrades: number; sent: number }> {
  const result = { checked: 0, newTrades: 0, sent: 0 };
  // Two overlapping runs in one server instance would announce the same trade twice.
  if (running) return result;
  running = true;
  try {
    const cfg = await getRuntimeConfig();
    if (cfg.mode !== "live") return result;
    const repo = await getRepository();
    const due = (await monitoredEvmWallets()).filter((w) => cfg.alchemyKeys[w.chain as EvmChain]).sort((a, b) => lastRead(a).localeCompare(lastRead(b))).slice(0, PER_RUN);
    const alerts = await alertSettings();
    const key = (t: Trade) => `${t.signature}|${t.tokenMint}|${t.side}`;
    for (const w of due) {
      const chain = w.chain as EvmChain;
      const before = new Set((await repo.listTrades(w.id, 500)).map(key));
      // The scheduled run stays inside the automation share of the daily cap.
      const res = await refreshEvmWallet(repo, w, chain, { ...cfg, heliusMaxPages: 1, dailyApiCap: limited ? Math.floor((cfg.dailyApiCap * cfg.automationShare) / 100) : cfg.dailyApiCap })
        .catch((e) => ({ ok: false, message: e instanceof Error ? e.message : "error" }));
      if (!res.ok) continue;
      result.checked++;
      const fresh = (await repo.listTrades(w.id, 500)).filter((t) => !before.has(key(t)) && Date.now() - Date.parse(t.blockTime) < FRESH_MS);
      result.newTrades += fresh.length;
      if (!lastRead(w) || !fresh.length || !alerts.enabled || !alerts.ready) continue;
      const lines = fresh.slice(0, 5).map((t) => `${t.side.toUpperCase()} ${t.tokenMint}\n${t.quoteAmount.toPrecision(4)} ${t.quoteKind === "NATIVE" ? NATIVE_SYMBOL[chain] : "USD"} · ${t.blockTime}`);
      const together = await othersBuying(repo, w, fresh);
      const sent = await sendTelegram(`${w.displayLabel ?? shortAddress(w.address, 6, 6)} (${chain})\n${lines.join("\n")}\n${together}Calculated from transfers. Research only.`);
      if (sent.ok) result.sent++;
    }
  } catch (e) {
    logger.warn("evm monitor failed", { error: e instanceof Error ? e.message : String(e) });
  } finally {
    running = false;
  }
  return result;
}
