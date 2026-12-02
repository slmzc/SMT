import "server-only";
import { logger } from "./logger";
import { getConfig } from "./repository";

/** The shapes are checked because the token goes into the request URL. */
function credentials() {
  const { telegramBotToken: token, telegramChatId: chat } = getConfig();
  return token && chat && /^\d+:[A-Za-z0-9_-]{20,}$/.test(token) && /^(-?\d+|@[A-Za-z0-9_]{4,})$/.test(chat) ? { token, chat } : null;
}
export const telegramReady = () => credentials() !== null;

/** Sends one plain-text message. The token is part of the URL, so neither the URL nor a raw error is ever logged. */
export async function sendTelegram(text: string, fetchImpl: typeof fetch = fetch): Promise<{ ok: boolean; reason?: string }> {
  const cred = credentials();
  if (!cred) return { ok: false, reason: "Telegram is not set up on the server." };
  try {
    const res = await fetchImpl(`https://api.telegram.org/bot${cred.token}/sendMessage`, {
      method: "POST", headers: { "content-type": "application/json" }, cache: "no-store", signal: AbortSignal.timeout(5_000),
      body: JSON.stringify({ chat_id: cred.chat, text: text.slice(0, 3500), link_preview_options: { is_disabled: true } }),
    });
    if (res.ok) return { ok: true };
    logger.warn("telegram refused a message", { status: res.status });
    return { ok: false, reason: `Telegram answered ${res.status}. Check the bot token and chat id, and that you have sent the bot a message first.` };
  } catch (e) {
    logger.warn("telegram unreachable", { error: e instanceof Error ? e.name : "error" });
    return { ok: false, reason: "Telegram could not be reached." };
  }
}
