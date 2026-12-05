import "server-only";
import {
  SATS_PER_BTC, btcAddressType, normalizeBtcAddress, splitAddressList, parseBtcAddressStats, parseBtcTx, toBtc, type BtcCategory, type BtcRepository, type BtcStoredTx, type BtcWallet, BTC_CATEGORIES,
} from "@smia/shared";
import { ALERTS_BTC_KEY, alertSettings } from "./alerts";
import { translator } from "./lang";
import { logger } from "./logger";
import { getBtcRepository, getConfig } from "./repository";
import { getSettingValues } from "./runtime-settings";
import { sendTelegram } from "./telegram";

/** Public block explorer data (Esplora API as served by mempool.space). No key. Public, shared rate limits. */
const BASE = "https://mempool.space/api";
const PER_RUN = 30;
const PAUSE_MS = 250;
const MAX_PAGES = 3;
const g = globalThis as unknown as { __smiaBtcPrice?: { at: number; usd: number | null } };

async function get(path: string, fetchImpl: typeof fetch): Promise<unknown> {
  let res: Response;
  try {
    res = await fetchImpl(`${BASE}${path}`, { cache: "no-store", signal: AbortSignal.timeout(12_000), headers: { accept: "application/json" } });
  } catch {
    throw new Error("The Bitcoin explorer could not be reached.");
  }
  if (res.status === 429) throw new Error("The Bitcoin explorer is limiting requests right now (rate limit). It will be tried again at the next run.");
  if (!res.ok) throw new Error(`The Bitcoin explorer answered ${res.status}.`);
  return res.json().catch(() => null);
}

/** BTC in USD, cached for five minutes. null when it cannot be read; amounts are then shown in BTC only. */
export async function btcPrice(fetchImpl: typeof fetch = fetch): Promise<number | null> {
  if (g.__smiaBtcPrice && Date.now() - g.__smiaBtcPrice.at < 300_000) return g.__smiaBtcPrice.usd;
  let usd: number | null = null;
  try {
    const p = (await get("/v1/prices", fetchImpl)) as { USD?: unknown } | null;
    usd = typeof p?.USD === "number" && p.USD > 0 ? p.USD : null;
  } catch {
    usd = null;
  }
  g.__smiaBtcPrice = { at: Date.now(), usd };
  return usd;
}

export async function addBtcWallet(address: string, label: string, category: string): Promise<{ existed: boolean }> {
  const a = normalizeBtcAddress(address);
  if (!btcAddressType(a)) throw new Error("That is not a valid Bitcoin address (the checksum or the form is wrong). Only mainnet addresses are accepted.");
  const name = label.replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim().slice(0, 60);
  if (!name) throw new Error("Give the wallet a name (whose it is).");
  const cat = (BTC_CATEGORIES as readonly string[]).includes(category) ? (category as BtcCategory) : "other";
  return getBtcRepository().upsertWallet({ address: a, label: name, category: cat }, new Date().toISOString());
}

export interface AddManyResult { added: number; existed: number; invalid: string[] }

/** Several addresses of one person or firm at once: one name and type for all of them, so they appear as one entity. */
export async function addBtcWallets(text: string, label: string, category: string): Promise<AddManyResult> {
  const list = splitAddressList(text);
  if (!list.length) throw new Error("Paste at least one Bitcoin address.");
  if (!label.replace(/[\p{Cc}\p{Cf}\s]+/gu, "")) throw new Error("Give the wallet a name (whose it is).");
  const out: AddManyResult = { added: 0, existed: 0, invalid: [] };
  for (const raw of list) {
    if (!btcAddressType(normalizeBtcAddress(raw))) { out.invalid.push(raw.slice(0, 20)); continue; }
    const r = await addBtcWallet(raw, label, category);
    if (r.existed) out.existed++; else out.added++;
  }
  return out;
}

export const addedMessage = (r: AddManyResult) => `added ${r.added}, already followed ${r.existed}${r.invalid.length ? `, not valid ${r.invalid.length} (${r.invalid.slice(0, 3).join(", ")}${r.invalid.length > 3 ? ", …" : ""})` : ""}`;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export interface BtcScanResult { checked: number; failed: number; newTxs: number; sent: number }

/** One pass over the followed wallets: balance, recent transactions, what is new. The first reading of a wallet is a starting point (no alerts). */
export async function runBtcScan(opts: { fetchImpl?: typeof fetch; limit?: number } = {}): Promise<BtcScanResult> {
  const f = opts.fetchImpl ?? fetch;
  const repo = getBtcRepository();
  const out: BtcScanResult = { checked: 0, failed: 0, newTxs: 0, sent: 0 };
  const wallets = (await repo.listWallets()).filter((w) => w.active).sort((a, b) => (a.lastCheckedAt ?? "").localeCompare(b.lastCheckedAt ?? "")).slice(0, opts.limit ?? PER_RUN);
  if (!wallets.length) return out;
  const usd = await btcPrice(f);
  const fresh: { wallet: BtcWallet; tx: BtcStoredTx }[] = [];
  for (const w of wallets) {
    const at = new Date().toISOString();
    try {
      const stats = parseBtcAddressStats(await get(`/address/${w.address}`, f));
      if (!stats) throw new Error("The explorer's answer was not an address summary.");
      const known = new Set((await repo.listTxs({ address: w.address, limit: 1000 })).map((t) => t.txid));
      let path = `/address/${w.address}/txs`;
      const toSave: BtcStoredTx[] = [];
      for (let page = 0; page < MAX_PAGES; page++) {
        const raw = await get(path, f);
        const list = Array.isArray(raw) ? raw : [];
        let unseen = 0;
        for (const r of list) {
          const e = parseBtcTx(w.address, r);
          if (!e) continue;
          if (!known.has(e.txid)) unseen++;
          toSave.push({ ...e, address: w.address, firstSeenAt: at, btcUsd: usd, isNew: w.baselineDone, notifiedAt: null });
        }
        const last = list.at(-1) as { txid?: unknown } | undefined;
        // Keep paging only while every transaction on the page is new: that means more may be waiting behind it.
        if (!w.baselineDone || unseen < list.length || list.length < 25 || typeof last?.txid !== "string") break;
        path = `/address/${w.address}/txs/chain/${last.txid}`;
        await sleep(PAUSE_MS);
      }
      const added = await repo.saveTxs(toSave);
      for (const tx of added) if (tx.isNew) fresh.push({ wallet: w, tx });
      if (w.balanceSats !== stats.balanceSats) await repo.addBalance({ address: w.address, observedAt: at, balanceSats: stats.balanceSats, btcUsd: usd });
      await repo.markChecked(w.address, { at, error: null, baselineDone: true, balanceSats: stats.balanceSats, txCount: stats.txCount });
      out.checked++;
      out.newTxs += added.filter((t) => t.isNew).length;
    } catch (e) {
      out.failed++;
      await repo.markChecked(w.address, { at, error: e instanceof Error ? e.message.slice(0, 200) : "Reading failed.", baselineDone: false }).catch(() => undefined);
      logger.warn("bitcoin: a wallet could not be read", { error: e instanceof Error ? e.name : "error" });
    }
    await sleep(PAUSE_MS);
  }
  out.sent = await sendBtcAlerts(repo, fresh);
  return out;
}

const clean = (s: string) => s.replace(/[\p{Cc}\p{Cf}]/gu, " ").slice(0, 40);
const short = (a: string) => (a.length > 14 ? `${a.slice(0, 6)}…${a.slice(-6)}` : a);

/** Telegram, only when alerts AND Bitcoin alerts are both ON: movements of at least the set amount, one message per run, 8 lines at most. */
async function sendBtcAlerts(repo: BtcRepository, fresh: readonly { wallet: BtcWallet; tx: BtcStoredTx }[]): Promise<number> {
  if (!fresh.length) return 0;
  const v = await getSettingValues();
  const s = await alertSettings();
  if (!s.enabled || v[ALERTS_BTC_KEY] !== 1 || !s.ready || getConfig().mode !== "live") return 0;
  const min = (v.btcAlertMinBtc ?? 10) * SATS_PER_BTC;
  const big = fresh.filter((x) => Math.abs(x.tx.netSats) >= min);
  if (!big.length) return 0;
  const t = translator(s.lang);
  const shown = big.slice(0, 8);
  const lines = shown.map(({ wallet, tx }) => {
    const btc = toBtc(Math.abs(tx.netSats));
    const usd = tx.btcUsd ? ` (~$${new Intl.NumberFormat("en-US", { notation: "compact", maximumSignificantDigits: 3 }).format(btc * tx.btcUsd)})` : "";
    const other = tx.counterparties[0] ? ` ${tx.direction === "in" ? t("from") : t("to")} ${short(tx.counterparties[0].address)}${tx.counterpartyCount > 1 ? ` +${tx.counterpartyCount - 1}` : ""}` : "";
    return `${tx.direction === "in" ? "🟢" : tx.direction === "out" ? "🔴" : "⚪"} ${clean(wallet.label)} (${t(wallet.category)}): ${tx.direction === "in" ? t("RECEIVED") : t("SENT")} ${btc.toFixed(btc >= 100 ? 1 : 3)} BTC${usd}${other}${tx.confirmed ? "" : ` · ${t("not confirmed yet")}`}${tx.batch ? ` · ${t("batch payment")}` : ""}`;
  });
  const text = [`${t("Bitcoin wallets moved")} (${big.length})`, ...lines, big.length > shown.length ? `+${big.length - shown.length}` : "", t("Observed on the public chain. Not advice.")].filter(Boolean).join("\n");
  if (!(await sendTelegram(text)).ok) return 0;
  await repo.markNotified(big.map((x) => ({ address: x.tx.address, txid: x.tx.txid })), new Date().toISOString());
  return big.length;
}

/** Demo mode: clearly synthetic wallets and transactions so the page can be tried without the network. */
export async function seedDemoBitcoin(repo: BtcRepository): Promise<void> {
  if ((await repo.listWallets()).length) return;
  const now = Date.now();
  const iso = (h: number) => new Date(now - h * 3_600_000).toISOString();
  const W = [
    { address: "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa", label: "Synthetic whale A", category: "whale" as const },
    { address: "3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy", label: "Synthetic fund B", category: "institution" as const },
    { address: "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4", label: "Synthetic exchange C", category: "exchange" as const },
  ];
  for (const w of W) { await repo.upsertWallet(w, iso(200)); await repo.markChecked(w.address, { at: iso(0.1), error: null, baselineDone: true, balanceSats: 0, txCount: 0 }); }
  const mk = (i: number, w: (typeof W)[number], net: number, hoursAgo: number, other: string): BtcStoredTx => ({
    address: w.address, txid: (i.toString(16).padStart(2, "0")).repeat(32), confirmed: hoursAgo > 0.5, blockHeight: hoursAgo > 0.5 ? 900_000 - Math.round(hoursAgo * 6) : null, blockTime: hoursAgo > 0.5 ? Math.floor((now - hoursAgo * 3_600_000) / 1000) : null,
    inSats: Math.max(net, 0), outSats: Math.max(-net, 0), netSats: net, direction: net >= 0 ? "in" : "out", feeSats: 4200, counterparties: [{ address: other, sats: Math.abs(net) }], counterpartyCount: 1, batch: false,
    firstSeenAt: iso(hoursAgo), btcUsd: 95_000, isNew: true, notifiedAt: null,
  });
  await repo.saveTxs([mk(1, W[0]!, 250 * SATS_PER_BTC, 3, "bc1qsyntheticsender000000000000000000000"), mk(2, W[0]!, -40 * SATS_PER_BTC, 30, "bc1qsyntheticreceiver0000000000000000000")]);
  await repo.saveTxs([mk(3, W[1]!, 1200 * SATS_PER_BTC, 0.3, "bc1qsyntheticcustody000000000000000000000"), mk(4, W[1]!, -15 * SATS_PER_BTC, 100, "bc1qsyntheticmanager0000000000000000000")]);
  await repo.saveTxs([mk(5, W[2]!, -800 * SATS_PER_BTC, 5, "bc1qsyntheticuser0000000000000000000000000"), mk(6, W[2]!, 650 * SATS_PER_BTC, 60, "bc1qsyntheticuser1111111111111111111111111")]);
  await repo.addBalance({ address: W[0]!.address, observedAt: iso(30), balanceSats: 1000 * SATS_PER_BTC, btcUsd: 95_000 });
  await repo.addBalance({ address: W[0]!.address, observedAt: iso(3), balanceSats: 1250 * SATS_PER_BTC, btcUsd: 95_000 });
  await repo.markChecked(W[0]!.address, { at: iso(0.1), error: null, baselineDone: true, balanceSats: 1250 * SATS_PER_BTC, txCount: 2 });
  await repo.markChecked(W[1]!.address, { at: iso(0.1), error: null, baselineDone: true, balanceSats: 5400 * SATS_PER_BTC, txCount: 2 });
  await repo.markChecked(W[2]!.address, { at: iso(0.1), error: null, baselineDone: true, balanceSats: 21_000 * SATS_PER_BTC, txCount: 2 });
}
