import { formatLKDate, formatLKDateTime } from "@smia/shared";

/** Sri Lanka time everywhere: DD/MM/YYYY | hh:mm am. */
export const formatDate = (iso: string | null | undefined) => formatLKDate(iso);
export const formatDateTime = (iso: string | null | undefined) => formatLKDateTime(iso);
export function timeAgo(iso: string | null | undefined, now = Date.now()) {
  if (!iso) return "never";
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}
export const formatInt = (n: number) => new Intl.NumberFormat("en-US").format(n);
export const formatPct = (n: number) => `${Math.round(n * 100)}%`;

export function formatAmount(n: number, max = 4) {
  if (!Number.isFinite(n)) return "—";
  const abs = Math.abs(n);
  if (abs >= 1_000_000) return new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 }).format(n);
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: abs >= 100 ? 1 : abs >= 1 ? 2 : max }).format(n);
}
export function formatSigned(n: number, max = 3) {
  return `${n > 0 ? "+" : ""}${formatAmount(n, max)}`;
}
export function formatHours(h: number | null) {
  if (h === null) return "—";
  if (h < 1) return `${Math.round(h * 60)} min`;
  if (h < 48) return `${h.toFixed(1)} h`;
  return `${(h / 24).toFixed(1)} days`;
}
/** Token supply: short form for reading (1B, 999.9M); show the full number alongside where space allows. */
export const formatSupply = (n: number) => new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 3 }).format(n);
