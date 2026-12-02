"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { CHAINS, CLUSTER_NOTE_MAX, CLUSTER_NOTE_MIN, CLUSTER_VERDICTS, ClusterFeedbackRefusedError } from "@smia/shared";
import { rebuildClusters } from "@/lib/clusters";
import { describeClusterDiff } from "@/lib/cluster-view";
import { getClusterRepository } from "@/lib/repository";
import { logger } from "@/lib/logger";

export interface ClusterActionState {
  ok: boolean;
  message: string;
}

function refresh() {
  revalidatePath("/clusters");
  revalidatePath("/radar");
  revalidatePath("/");
}

/** Rebuild = a NEW numbered run. Earlier runs and every decision are kept. */
// useActionState passes the previous state first; a rebuild has no use for it.
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export async function rebuildClustersAction(_prev: ClusterActionState | null): Promise<ClusterActionState> {
  try {
    const r = await rebuildClusters();
    refresh();
    return { ok: true, message: describeClusterDiff(r.run.version, r.clusters, r.diff) };
  } catch (e) {
    logger.error("rebuildClustersAction failed", { error: e instanceof Error ? e.message : String(e) });
    return { ok: false, message: "The clusters could not be rebuilt. The previous run is unchanged. Check the server logs." };
  }
}

const reviewSchema = z.object({
  chain: z.enum(CHAINS),
  clusterKey: z.string().regex(/^cl-[0-9a-f]{16}$/, "Invalid cluster key"),
  verdict: z.enum(CLUSTER_VERDICTS),
  note: z.string().trim().min(CLUSTER_NOTE_MIN, `Audit note must be at least ${CLUSTER_NOTE_MIN} characters`).max(CLUSTER_NOTE_MAX),
});

/**
 * Confirm or dismiss one cluster with an audit note. The member list is read from the stored cluster on the server,
 * never taken from the browser, and a decision about a cluster that is not in the latest run is refused.
 */
export async function reviewClusterAction(_prev: ClusterActionState | null, formData: FormData): Promise<ClusterActionState> {
  const parsed = reviewSchema.safeParse({
    chain: formData.get("chain"),
    clusterKey: formData.get("clusterKey"),
    verdict: formData.get("verdict"),
    note: formData.get("note"),
  });
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Invalid input" };
  try {
    const repo = await getClusterRepository();
    const current = (await repo.listClusters(parsed.data.chain)).find((c) => c.key === parsed.data.clusterKey);
    if (!current) return { ok: false, message: "This cluster is not in the latest run any more (it changed or was removed). Refresh the page and review the current cluster." };
    await repo.recordFeedback({ chain: parsed.data.chain, clusterKey: current.key, members: current.members, verdict: parsed.data.verdict, actor: "user", note: parsed.data.note });
    refresh();
    return { ok: true, message: parsed.data.verdict === "confirmed" ? "Marked as confirmed." : "Marked as dismissed." };
  } catch (e) {
    if (e instanceof ClusterFeedbackRefusedError) return { ok: false, message: e.message };
    logger.error("reviewClusterAction failed", { error: e instanceof Error ? e.message : String(e) });
    return { ok: false, message: "Could not save the decision. Check the server logs." };
  }
}
