"use server";

import { revalidatePath } from "next/cache";
import { analyzeTokenStep, type AnalysisStep } from "@/lib/token-analysis";

export async function analyzeTokenAction(tokenId: string, find: boolean, skip: string[]): Promise<AnalysisStep> {
  const step = await analyzeTokenStep(String(tokenId), Boolean(find), Array.isArray(skip) ? skip.slice(0, 200).map(String) : []);
  revalidatePath(`/tokens/${tokenId}`);
  if (step.done) for (const p of ["/winners", "/clusters", "/relationships", "/wallets"]) revalidatePath(p);
  return step;
}
