import "server-only";
import { getSettingValues } from "./runtime-settings";

/** What a page asks of a read: explicitly (`1` / `again` in the link) or by itself when the setting is on. */
export interface ReadAsk { read: boolean; again: boolean; explicit: boolean }

/** After a read that gave nothing, the same read is not started again by itself for this long (per server instance). */
const RETRY_MS = 10 * 60_000;
const tried = ((globalThis as { __smiaAutoTried?: Map<string, number> }).__smiaAutoTried ??= new Map());

export const isLive = (flags: Record<string, string | undefined>) => flags.live === "1";

/**
 * `flag` is the link value. A refresh of one part of the page (`live=1`) only does what was asked, never the automatic reads,
 * so pressing one button cannot start the others. Automatic reads are skipped for a while after one came back empty.
 */
export async function readAsk(flags: Record<string, string | undefined>, name: string, key: string): Promise<ReadAsk> {
  const flag = flags[name];
  if (flag === "again") return { read: true, again: true, explicit: true };
  if (flag === "1") return { read: true, again: false, explicit: true };
  if (isLive(flags)) return { read: false, again: false, explicit: false };
  let on = true;
  try { on = (await getSettingValues()).autoLoadReads !== 0; } catch { on = true; }
  if (!on) return { read: false, again: false, explicit: false };
  const last = tried.get(`${name}|${key}`);
  if (last && Date.now() - last < RETRY_MS) return { read: false, again: false, explicit: false };
  tried.set(`${name}|${key}`, Date.now());
  if (tried.size > 500) tried.delete(tried.keys().next().value as string);
  return { read: true, again: false, explicit: false };
}
