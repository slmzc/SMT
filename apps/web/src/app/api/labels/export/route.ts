import { exportLabelsCsv, exportLabelsJson } from "@smia/shared";
import { getEntityLabelRepository } from "@/lib/entity-labels";
import { logger } from "@/lib/logger";

export const dynamic = "force-dynamic";

/** Exports entity labels (CSV or JSON) with all provenance fields. `?all=1` includes retracted labels. Behind the same access control as every page. */
export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const format = url.searchParams.get("format") === "json" ? "json" : "csv";
    const repo = await getEntityLabelRepository();
    const labels = await repo.listEntityLabels({ includeRetracted: url.searchParams.get("all") === "1", limit: 20000 });
    const body = format === "json" ? exportLabelsJson(labels) : exportLabelsCsv(labels);
    return new Response(body, {
      status: 200,
      headers: {
        "content-type": format === "json" ? "application/json; charset=utf-8" : "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="smia-entity-labels.${format}"`,
        "cache-control": "no-store",
      },
    });
  } catch (e) {
    logger.error("label export failed", { error: e instanceof Error ? e.message : String(e) });
    return new Response("Could not export labels", { status: 500 });
  }
}
