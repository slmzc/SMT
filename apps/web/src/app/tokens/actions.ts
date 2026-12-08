"use server";

import { revalidatePath } from "next/cache";
import { tokenIntakeSchema, intakeToken, findGroupCandidates, CHAINS } from "@smia/shared";
import { getConfig, getTokenRepository, getTokenGroupRepository } from "@/lib/repository";
import { refreshTokenResearchById } from "@/lib/token-research";
import { evaluateTokenQualificationById } from "@/lib/token-qualification";
import { logger } from "@/lib/logger";
import type { ActionState } from "@/components/action-form";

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
    // ONLY auto-group for "verified" (known stablecoins/majors) and "same-address" (identical EVM contract).
    // "name-symbol" matches are too unreliable (same name ≠ same coin, abandoned contracts) — those are manual only.
    if (res.tokenCreated) {
      try {
        const groupRepo = await getTokenGroupRepository();
        if (groupRepo) {
          const repo = await getTokenRepository();
          const all = await repo.listTokens({ pageSize: 2000 });
          const candidates = findGroupCandidates(
            res.token.chain, res.token.address, res.token.symbol ?? "", res.token.name,
            all.items.filter((t) => t.id !== res.token.id).map((t) => ({ id: t.id, chain: t.chain, address: t.address, symbol: t.symbol, name: t.name, groupId: t.groupId })),
          ).filter((c) => c.basis === "verified" || c.basis === "same-address");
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
    // Resolve identity + market data (best effort, 15 s cap). The token is saved either way; failures can be retried with "Refresh research".
    let resolved = "";
    if (cfg.mode === "live") {
      try {
        const raceTimeout = <T2>(p: Promise<T2>, ms: number): Promise<T2> =>
          Promise.race([p, new Promise<never>((_, rej) => setTimeout(() => rej(new Error("timeout")), ms))]);
        const r = await raceTimeout(refreshTokenResearchById(res.token.id), 15_000);
        await raceTimeout(evaluateTokenQualificationById(res.token.id), 10_000).catch((e) => logger.warn("auto qualification failed", { error: e instanceof Error ? e.message : String(e) }));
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

/**
 * Link a cross-chain contract to an existing token's group.
 * If the target token doesn't exist, it's created via intake first.
 * Both tokens end up in the same group.
 */
export async function linkCrossChainAction(_prev: ActionState | null, formData: FormData): Promise<ActionState> {
  const parentTokenId = formData.get("parentTokenId") as string;
  const chain = formData.get("chain") as string;
  const address = (formData.get("address") as string)?.trim();

  if (!parentTokenId) return { ok: false, message: "Missing parent token ID.", at: Date.now() };
  if (!chain || !CHAINS.includes(chain as (typeof CHAINS)[number])) return { ok: false, message: "Select a valid network.", at: Date.now() };
  if (!address) return { ok: false, message: "Enter the contract address.", at: Date.now() };

  try {
    const cfg = getConfig();
    if (cfg.mode === "unconfigured") return { ok: false, message: "SMIA is not configured.", at: Date.now() };

    const repo = await getTokenRepository();
    const groupRepo = await getTokenGroupRepository();
    if (!groupRepo) return { ok: false, message: "Token group repository not available.", at: Date.now() };

    // Load the parent token
    const parent = await repo.getToken(parentTokenId);
    if (!parent) return { ok: false, message: "Parent token not found.", at: Date.now() };

    // Don't allow linking to the same chain
    if (parent.chain === chain) return { ok: false, message: "Cannot link to the same network. Choose a different network.", at: Date.now() };

    // Intake the sibling token (creates if not existing)
    const siblingRes = await intakeToken(repo, {
      chain: chain as (typeof CHAINS)[number],
      address,
      source: "manual",
      actor: "user:cross-chain-link",
      metadata: { linkedFrom: parentTokenId },
    });
    const siblingToken = siblingRes.token;

    // Resolve identity in live mode (best effort)
    if (cfg.mode === "live" && siblingRes.tokenCreated) {
      try {
        await refreshTokenResearchById(siblingToken.id);
        await evaluateTokenQualificationById(siblingToken.id).catch(() => {});
      } catch (e) {
        logger.warn("auto research for cross-chain sibling failed", { error: e instanceof Error ? e.message : String(e) });
      }
    }

    // If parent already has a group, add sibling to it
    if (parent.groupId) {
      if (siblingToken.groupId === parent.groupId) {
        return { ok: true, message: "This token is already linked in the same group.", at: Date.now() };
      }
      // Auto-remove any existing member on the same chain (one network = one contract)
      const existingGroup = await groupRepo.getGroup(parent.groupId);
      if (existingGroup) {
        for (const m of existingGroup.members) {
          if (m.chain === chain && m.tokenId !== parent.id) {
            await groupRepo.removeFromGroup(m.tokenId);
            logger.info("auto-removed conflicting same-chain member from group", { removed: m.tokenId, chain, replacedBy: siblingToken.id });
          }
        }
      }
      await groupRepo.addToGroup(parent.groupId, siblingToken.id);
    } else {
      // Create a new group with parent + sibling
      const group = await groupRepo.createGroup(
        parent.symbol ?? siblingToken.symbol ?? "UNKNOWN",
        parent.name ?? siblingToken.name,
        parent.logoUrl ?? siblingToken.logoUrl,
      );
      await groupRepo.addToGroup(group.id, parent.id);
      await groupRepo.addToGroup(group.id, siblingToken.id);
    }

    revalidatePath(`/tokens/${parentTokenId}`);
    revalidatePath(`/tokens/${siblingToken.id}`);
    revalidatePath("/tokens");

    const label = siblingToken.symbol ?? siblingToken.name ?? address;
    return { ok: true, message: `Linked ${label} on ${chain} to this token's cross-chain group.`, at: Date.now() };
  } catch (e) {
    if (e instanceof Error && /valid.*address/i.test(e.message)) return { ok: false, message: e.message, at: Date.now() };
    logger.error("linkCrossChainAction failed", { error: e instanceof Error ? e.message : String(e) });
    return { ok: false, message: "Could not link the token. Check the server logs.", at: Date.now() };
  }
}

/**
 * Link an existing token (by ID) to the parent's cross-chain group.
 * Used by the suggestion UI when name-symbol matches are found.
 */
export async function linkExistingTokenAction(_prev: ActionState | null, formData: FormData): Promise<ActionState> {
  const parentTokenId = formData.get("parentTokenId") as string;
  const siblingTokenId = formData.get("siblingTokenId") as string;
  if (!parentTokenId || !siblingTokenId) return { ok: false, message: "Missing token IDs.", at: Date.now() };

  try {
    const repo = await getTokenRepository();
    const groupRepo = await getTokenGroupRepository();
    if (!groupRepo) return { ok: false, message: "Token group repository not available.", at: Date.now() };

    const parent = await repo.getToken(parentTokenId);
    const sibling = await repo.getToken(siblingTokenId);
    if (!parent) return { ok: false, message: "Parent token not found.", at: Date.now() };
    if (!sibling) return { ok: false, message: "Sibling token not found.", at: Date.now() };

    if (parent.groupId && sibling.groupId === parent.groupId) {
      return { ok: true, message: "Already linked in the same group.", at: Date.now() };
    }

    // A network can have only one contract for a token — auto-remove any conflicting same-chain member
    if (parent.groupId) {
      const existingGroup = await groupRepo.getGroup(parent.groupId);
      if (existingGroup) {
        for (const m of existingGroup.members) {
          if (m.chain === sibling.chain && m.tokenId !== parent.id) {
            await groupRepo.removeFromGroup(m.tokenId);
            logger.info("auto-removed conflicting same-chain member from group", { removed: m.tokenId, chain: sibling.chain, replacedBy: siblingTokenId });
          }
        }
      }
      await groupRepo.addToGroup(parent.groupId, siblingTokenId);
    } else {
      const group = await groupRepo.createGroup(
        parent.symbol ?? sibling.symbol ?? "UNKNOWN",
        parent.name ?? sibling.name,
        parent.logoUrl ?? sibling.logoUrl,
      );
      await groupRepo.addToGroup(group.id, parent.id);
      await groupRepo.addToGroup(group.id, siblingTokenId);
    }

    revalidatePath(`/tokens/${parentTokenId}`);
    revalidatePath(`/tokens/${siblingTokenId}`);
    revalidatePath("/tokens");
    return { ok: true, message: `Linked ${sibling.symbol ?? sibling.address} to this group.`, at: Date.now() };
  } catch (e) {
    logger.error("linkExistingTokenAction failed", { error: e instanceof Error ? e.message : String(e) });
    return { ok: false, message: "Could not link the token.", at: Date.now() };
  }
}

/**
 * Remove a sibling from a cross-chain group (unlink).
 */
export async function unlinkFromGroupAction(_prev: ActionState | null, formData: FormData): Promise<ActionState> {
  const tokenId = formData.get("tokenId") as string;
  const parentTokenId = formData.get("parentTokenId") as string;
  if (!tokenId) return { ok: false, message: "Missing token ID.", at: Date.now() };
  try {
    const groupRepo = await getTokenGroupRepository();
    if (!groupRepo) return { ok: false, message: "Token group repository not available.", at: Date.now() };
    await groupRepo.removeFromGroup(tokenId);
    revalidatePath(`/tokens/${parentTokenId}`);
    revalidatePath(`/tokens/${tokenId}`);
    revalidatePath("/tokens");
    return { ok: true, message: "Token removed from cross-chain group.", at: Date.now() };
  } catch (e) {
    logger.error("unlinkFromGroupAction failed", { error: e instanceof Error ? e.message : String(e) });
    return { ok: false, message: "Could not unlink the token.", at: Date.now() };
  }
}
