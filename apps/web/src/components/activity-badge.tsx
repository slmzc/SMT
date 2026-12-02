import { ACTIVITY_TEXT, type ActivityStatus } from "@smia/shared";
import { formatDate } from "@/lib/format";
import { Badge } from "./ui";

/** Says nothing for active wallets in lists; `always` shows every state. */
export function ActivityBadge({ status, always = false }: { status: ActivityStatus | undefined; always?: boolean }) {
  if (!status || (!always && (status.state === "active" || status.state === "unknown"))) return null;
  const text = ACTIVITY_TEXT[status.state];
  return (
    <Badge tone={status.state === "active" ? "good" : status.state === "quiet" ? "warn" : "neutral"} title={text.help}>
      {text.label}{status.lastTradeAt && status.state !== "active" ? ` · last trade ${formatDate(status.lastTradeAt)}` : ""}
    </Badge>
  );
}
