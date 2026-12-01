import { getRepository } from "@/lib/repository";
import { logger } from "@/lib/logger";

export const dynamic = "force-dynamic";

function csvCell(value: unknown): string {
  const s = value === null || value === undefined ? "" : String(value);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Exports the wallet database as CSV. Server-side only; never includes secrets. */
export async function GET() {
  try {
    const repo = await getRepository();
    const page = await repo.listWallets({ status: "all", pageSize: 100, page: 1 });
    const rows: string[] = [
      ["id", "chain", "address", "display_label", "status", "score", "confidence", "risk", "tags", "discovery_count", "first_seen_at", "last_seen_at"].join(","),
    ];
    for (const w of page.items) {
      rows.push([
        w.id, w.chain, w.address, w.displayLabel, w.status,
        w.latestScore?.score ?? "", w.latestScore?.confidence ?? "", w.latestScore?.risk ?? "",
        w.tags.map((t) => t.tag).join("|"), w.discoveryCount, w.firstSeenAt, w.lastSeenAt,
      ].map(csvCell).join(","));
    }
    return new Response(rows.join("\n"), {
      status: 200,
      headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="smia-wallets.csv"', "cache-control": "no-store" },
    });
  } catch (e) {
    logger.error("wallet CSV export failed", { error: e instanceof Error ? e.message : String(e) });
    return new Response("Could not export wallets", { status: 500 });
  }
}
