"use server";

import { revalidatePath } from "next/cache";
import { JOB_IDS, updateJob, type JobId } from "@smia/shared";
import { runJobs } from "@/lib/jobs";
import { logger } from "@/lib/logger";
import { getJobRepository } from "@/lib/repository";
import type { ActionState } from "@/components/action-form";

function state(ok: boolean, message: string): ActionState { return { ok, message, at: Date.now() }; }
const jobId = (f: FormData): JobId | undefined => JOB_IDS.find((id) => id === String(f.get("job")));

export async function setSchedulerPausedAction(_prev: ActionState | null, f: FormData): Promise<ActionState> {
  const paused = f.get("paused") !== "false";
  try {
    await (await getJobRepository()).setControl({ paused });
    revalidatePath("/queue");
    return state(true, paused ? "Scheduler paused." : "Scheduler started.");
  } catch (e) {
    logger.error("setSchedulerPausedAction failed", { error: e instanceof Error ? e.message : String(e) });
    return state(false, e instanceof Error ? e.message : String(e));
  }
}

export async function runJobAction(_prev: ActionState | null, f: FormData): Promise<ActionState> {
  const id = jobId(f);
  if (!id) return state(false, "Unknown job");
  try {
    const r = await runJobs("manual", id);
    revalidatePath("/queue");
    return state(true, r.reason ?? r.ran.map((x) => `${x.status}: ${x.message}`).join(" "));
  } catch (e) {
    logger.error("runJobAction failed", { error: e instanceof Error ? e.message : String(e) });
    return state(false, e instanceof Error ? e.message : String(e));
  }
}

export async function saveJobAction(_prev: ActionState | null, f: FormData): Promise<ActionState> {
  const id = jobId(f);
  if (!id) return state(false, "Unknown job");
  try {
    await updateJob(await getJobRepository(), id, {
      enabled: f.get("enabled") === "on",
      intervalMinutes: Number(f.get("intervalMinutes")),
      dailyCallQuota: Number(f.get("dailyCallQuota")),
    });
    revalidatePath("/queue");
    return state(true, "Job saved.");
  } catch (e) {
    logger.error("saveJobAction failed", { error: e instanceof Error ? e.message : String(e) });
    return state(false, e instanceof Error ? e.message : String(e));
  }
}

export async function resumeJobAction(_prev: ActionState | null, f: FormData): Promise<ActionState> {
  const id = jobId(f);
  if (!id) return state(false, "Unknown job");
  try {
    await updateJob(await getJobRepository(), id, { resume: true });
    revalidatePath("/queue");
    return state(true, "Job resumed; it is due at the next tick.");
  } catch (e) {
    logger.error("resumeJobAction failed", { error: e instanceof Error ? e.message : String(e) });
    return state(false, e instanceof Error ? e.message : String(e));
  }
}
