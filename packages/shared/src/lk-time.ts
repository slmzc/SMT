/**
 * How the app shows dates: Sri Lanka time (GMT+5:30, no daylight saving), as "DD/MM/YYYY | hh:mm am".
 * Display only. Stored values, exports, budgets and scheduled windows stay in UTC.
 * Built from arithmetic on purpose, so server and browser always print the same text.
 */
export const LK_OFFSET_MINUTES = 330;

type Input = string | number | Date | null | undefined;
const pad = (n: number) => String(n).padStart(2, "0");

/** The instant shifted so that its UTC fields read as Sri Lanka wall-clock time. */
function wall(value: Input): Date | null {
  if (value === null || value === undefined || value === "") return null;
  const ms = new Date(value).getTime();
  return Number.isFinite(ms) ? new Date(ms + LK_OFFSET_MINUTES * 60_000) : null;
}

const date = (d: Date) => `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`;
const time = (d: Date) => `${pad(d.getUTCHours() % 12 || 12)}:${pad(d.getUTCMinutes())} ${d.getUTCHours() < 12 ? "am" : "pm"}`;

export function formatLKDate(value: Input): string {
  const d = wall(value);
  return d ? date(d) : "—";
}
export function formatLKTime(value: Input): string {
  const d = wall(value);
  return d ? time(d) : "—";
}
export function formatLKDateTime(value: Input): string {
  const d = wall(value);
  return d ? `${date(d)} | ${time(d)}` : "—";
}
/** Short axis label: "DD/MM hh:mm am". */
export function formatLKShort(value: Input): string {
  const d = wall(value);
  return d ? `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)} ${time(d)}` : "—";
}
