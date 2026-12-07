"use server";

import { revalidatePath } from "next/cache";
import { tokenIntakeSchema, intakeToken, findGroupCandidates } from "@smia/shared";
import { getConfig, getTokenRepository, getTokenGroupRepository } from "@/lib/repository";
import { refreshTokenResearchById } from "@/lib/token-research";
import { evaluateTokenQualificationById } from "@/lib/token-qualification";
import { logger } from "@/lib/logger";

export interface TokenIntakeState {
  ok: boolean;
  message: string;
  tokenId?: string;
  /** true = open the token page and start the buyer analysis. */
  analyze?: boolean;
}

export async function intakeTokenAction(_prev: TokenIntakeState | null, formData: FormData): Promise<TokenIntakeState> {
  const parsed = tokenIntakeSchema.safeParse({
    chain: formData.get("chain"),
    address: formData.get("address"),
    symbol: (formData.get("symbol") as string) || undefined,
    name: (formData.get("name") as string) || undefined,
    decimals: formData.get("decimals") ? formData.get("decimals") : undefined,
    reason: (formData.get("reason") as string) || undefined,
  });
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Invalid input" };
  try {
    const cfg = getConfig();
    if (cfg.mode === "unconfigured") return { ok: false, message: "SMIA is not configured. Connect a database or enable demo mode." };
    const res = await intakeToken(await getTokenRepository(), {
      ...parsed.data,
      source: "manual",
      actor: "user:tokens",
      metadata: { intake: "manual" },
    });
    // Auto-group: find cross-chain siblings and create/join a group (best effort).
    if (res.tokenCreated) {
      try {
        const groupRepo = await getTokenGroupRepository();
        if (groupRepo) {
          const repo = await getTokenRepository();
          const all = await repo.listTokens({ pageSize: 2000 });
          const candidates = findGroupCandidates(
            res.token.chain, res.token.address, res.token.symbol ?? "", res.token.name,
            all.items.filter((t) => t.id !== res.token.id).map((t) => ({ id: t.id, chain: t.chain, address: t.address, symbol: t.symbol, name: t.name, groupId: t.groupId })),
          );
          if (candidates.length > 0) {
            // Check if any candidate is already in a group
            const existingGroupMember = candidates.find((c) => all.items.find((t) => t.id === c.tokenId)?.groupId);
            const existingGroupId = existingGroupMember ? all.items.find((t) => t.id === existingGroupMember.tokenId)?.groupId : null;
            if (existingGroupId) {
              await groupRepo.addToGroup(existingGroupId, res.token.id);
            } else {
              const group = await groupRepo.createGroup(res.token.symbol ?? candidates[0]?.symbol ?? "UNKNOWN", res.token.name, res.token.logoUrl);
              await groupRepo.addToGroup(group.id, res.token.id);
              for (const c of candidates) await groupRepo.addToGroup(group.id, c.tokenId);
            }
          }
        }
      } catch (e) {
        logger.warn("auto-group after intake failed", { error: e instanceof Error ? e.message : String(e) });
      }
    }
    // Resolve identity + market data immediately (best effort). The token is saved either way; failures can be retried with "Refresh research".
    let resolved = "";
    if (cfg.mode === "live") {
      try {
        const r = await refreshTokenResearchById(res.token.id);
        await evaluateTokenQualificationById(res.token.id).catch((e) => logger.warn("auto qualification failed", { error: e instanceof Error ? e.message : String(e) }));
        const fresh = await (await getTokenRepository()).getToken(res.token.id);
        const label = [fresh?.symbol, fresh?.name].filter(Boolean).join(" · ");
        resolved = label ? ` Resolved: ${label}${fresh?.decimals != null ? ` (${fresh.decimals} decimals)` : ""}.` : r.errors.length ? ` Details could not be resolved automatically (${r.errors[0]}); open the token and use Refresh research to retry.` : " No provider has data for this token yet; retry later with Refresh research.";
      } catch (e) {
        logger.error("auto research after intake failed", { error: e instanceof Error ? e.message : String(e) });
        resolved = " Automatic detail lookup failed; open the token and use Refresh research to retry.";
      }
    }
    revalidatePath("/tokens");
    revalidatePath("/");
    return {
      ok: true,
      tokenId: res.token.id,
      analyze: res.token.chain === "solana",
      message: (res.tokenCreated
        ? `Token research record created for ${res.token.symbol ?? res.token.address}.`
        : `Token already registered — intake history ${res.eventAdded ? "updated" : "unchanged"}.`) + resolved,
    };
  } catch (e) {
    if (e instanceof Error && /valid Solana address|valid .* address/i.test(e.message)) return { ok: false, message: e.message };
    logger.error("intakeTokenAction failed", { error: e instanceof Error ? e.message : String(e) });
    return { ok: false, message: "Could not save the token. Check the server logs." };
  }
}
