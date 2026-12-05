import "server-only";

const MIN_GAP_MS = 60_000;
const g = globalThis as unknown as { __smiaAutoScan?: Map<string, { running: boolean; lastEnd: number }> };

/**
 * Runs `scan` for a page that asks on a timer, but only when (a) the oldest reading is older than `minutes` (0 = never from a page),
 * (b) no other run of the same kind is going, and (c) the last run ended at least a minute ago. This keeps many open tabs from
 * multiplying provider requests. The scheduler's own runs are not affected.
 */
export async function throttledScan(
  key: string,
  due: { minutes: number; oldest: number | null },
  scan: () => Promise<{ checked: number; changes: number }>,
  now = Date.now(),
): Promise<{ ran: boolean; checked: number; changes: number }> {
  const none = { ran: false, checked: 0, changes: 0 };
  if (due.minutes <= 0 || due.oldest === null || now - due.oldest < due.minutes * 60_000) return none;
  const states = (g.__smiaAutoScan ??= new Map());
  const st = states.get(key) ?? { running: false, lastEnd: 0 };
  states.set(key, st);
  if (st.running || now - st.lastEnd < MIN_GAP_MS) return none;
  st.running = true;
  try {
    const r = await scan();
    return { ran: true, ...r };
  } finally {
    st.running = false;
    st.lastEnd = Date.now();
  }
}
