"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { JOB_IDS, updateJob, type JobId } from "@smia/shared";
import { runJobs } from "@/lib/jobs";
import { logger } from "@/lib/logger";
import { getJobRepository } from "@/lib/repository";

const jobId = (f: FormData): JobId | undefined => JOB_IDS.find((id) => id === String(f.get("job")));

async function done(work: () => Promise<string>): Promise<never> {
  let query: string;
  try {
    query = `msg=${encodeURIComponent(await work())}`;
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    logger.error("jobs action failed", { error: message });
    query = `error=${encodeURIComponent(message.slice(0, 200))}`;
  }
  revalidatePath("/queue");
  redirect(`/queue?${query}`);
}

export async function setSchedulerPausedAction(f: FormData): Promise<void> {
  const paused = f.get("paused") !== "false";
  await done(async () => {
    await (await getJobRepository()).setControl({ paused });
    return paused ? "Scheduler paused." : "Scheduler started.";
  });
}

export async function runJobAction(f: FormData): Promise<void> {
  const id = jobId(f);
  await done(async () => {
    if (!id) throw new Error("Unknown job");
    const r = await runJobs("manual", id);
    return r.reason ?? r.ran.map((x) => `${x.status}: ${x.message}`).join(" ");
  });
}

export async function saveJobAction(f: FormData): Promise<void> {
  const id = jobId(f);
  await done(async () => {
    if (!id) throw new Error("Unknown job");
    await updateJob(await getJobRepository(), id, {
      enabled: f.get("enabled") === "on",
      intervalMinutes: Number(f.get("intervalMinutes")),
      dailyCallQuota: Number(f.get("dailyCallQuota")),
    });
    return "Job saved.";
  });
}

export async function resumeJobAction(f: FormData): Promise<void> {
  const id = jobId(f);
  await done(async () => {
    if (!id) throw new Error("Unknown job");
    await updateJob(await getJobRepository(), id, { resume: true });
    return "Job resumed; it is due at the next tick.";
  });
}
