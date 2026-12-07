"use server";

import type { WalletAnalysisInput, AutoNamingInput, TradeSignalInput, AlertSummaryInput } from "@smia/shared";
import { analyzeWallet, suggestWalletName, commentOnSignal, summarizeAlerts, isAiEnabled } from "@/lib/ai-service";
import type { ActionState } from "@/components/action-form";

export async function aiAnalyzeWalletAction(_prev: ActionState | null, formData: FormData): Promise<ActionState> {
  if (!isAiEnabled()) return { ok: false, message: "AI features are not enabled. Set AI_ENABLED=true and configure AI_PROVIDER in your environment.", at: Date.now() };
  const raw = formData.get("input") as string;
  if (!raw) return { ok: false, message: "Missing input data", at: Date.now() };
  try {
    const input: WalletAnalysisInput = JSON.parse(raw);
    const result = await analyzeWallet(input);
    if (!result) return { ok: false, message: "AI analysis returned no result. Check your AI provider configuration.", at: Date.now() };
    return { ok: true, message: JSON.stringify(result), at: Date.now() };
  } catch (e) {
    return { ok: false, message: `Analysis failed: ${e instanceof Error ? e.message : String(e)}`, at: Date.now() };
  }
}

export async function aiSuggestNameAction(_prev: ActionState | null, formData: FormData): Promise<ActionState> {
  if (!isAiEnabled()) return { ok: false, message: "AI features are not enabled. Set AI_ENABLED=true and configure AI_PROVIDER in your environment.", at: Date.now() };
  const raw = formData.get("input") as string;
  if (!raw) return { ok: false, message: "Missing input data", at: Date.now() };
  try {
    const input: AutoNamingInput = JSON.parse(raw);
    const result = await suggestWalletName(input);
    if (!result) return { ok: false, message: "AI naming returned no result. Check your AI provider configuration.", at: Date.now() };
    return { ok: true, message: JSON.stringify(result), at: Date.now() };
  } catch (e) {
    return { ok: false, message: `Naming failed: ${e instanceof Error ? e.message : String(e)}`, at: Date.now() };
  }
}

export async function aiSignalCommentaryAction(_prev: ActionState | null, formData: FormData): Promise<ActionState> {
  if (!isAiEnabled()) return { ok: false, message: "AI features are not enabled. Set AI_ENABLED=true and configure AI_PROVIDER in your environment.", at: Date.now() };
  const raw = formData.get("input") as string;
  if (!raw) return { ok: false, message: "Missing input data", at: Date.now() };
  try {
    const input: TradeSignalInput = JSON.parse(raw);
    const result = await commentOnSignal(input);
    if (!result) return { ok: false, message: "AI signal analysis returned no result.", at: Date.now() };
    return { ok: true, message: JSON.stringify(result), at: Date.now() };
  } catch (e) {
    return { ok: false, message: `Signal analysis failed: ${e instanceof Error ? e.message : String(e)}`, at: Date.now() };
  }
}

export async function aiAlertSummaryAction(_prev: ActionState | null, formData: FormData): Promise<ActionState> {
  if (!isAiEnabled()) return { ok: false, message: "AI features are not enabled. Set AI_ENABLED=true and configure AI_PROVIDER in your environment.", at: Date.now() };
  const raw = formData.get("input") as string;
  if (!raw) return { ok: false, message: "Missing input data", at: Date.now() };
  try {
    const input: AlertSummaryInput = JSON.parse(raw);
    const result = await summarizeAlerts(input);
    if (!result) return { ok: false, message: "AI summary returned no result.", at: Date.now() };
    return { ok: true, message: JSON.stringify(result), at: Date.now() };
  } catch (e) {
    return { ok: false, message: `Summary failed: ${e instanceof Error ? e.message : String(e)}`, at: Date.now() };
  }
}
