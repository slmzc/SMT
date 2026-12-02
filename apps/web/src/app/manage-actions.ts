"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { CHAINS, normalizeAddress, type Chain } from "@smia/shared";
import { logger } from "@/lib/logger";
import { getRepository, getTokenRepository } from "@/lib/repository";
import { refreshTokenResearchById } from "@/lib/token-research";

export interface ManageState { error?: string }
type Outcome = ManageState & { go?: string };

/** redirect() works by throwing, so it is called outside every try block. */
function done(r: Outcome): ManageState {
  if (r.go) redirect(r.go);
  return r;
}

const IN_USE = "This token is used by a reverse-trace campaign, so it is kept.";
const read = (f: FormData) => ({ kind: f.get("kind") === "token" ? ("token" as const) : ("wallet" as const), id: String(f.get("id") ?? "").slice(0, 64) });
const refresh = () => ["/", "/wallets", "/tokens", "/watchlists"].forEach((p) => revalidatePath(p));

export async function removeEntryAction(_prev: ManageState | null, formData: FormData): Promise<ManageState> {
  return done(await remove(formData));
}

export async function correctEntryAction(_prev: ManageState | null, formData: FormData): Promise<ManageState> {
  return done(await correct(formData));
}

async function remove(formData: FormData): Promise<Outcome> {
  const { kind, id } = read(formData);
  if (formData.get("confirm") !== "on") return { error: "Tick the box to confirm." };
  try {
    if (kind === "token") {
      const result = await (await getTokenRepository()).removeToken(id);
      if (result === "in_use") return { error: IN_USE };
    } else {
      await (await getRepository()).removeWallet(id);
    }
    refresh();
    return { go: kind === "token" ? "/tokens" : "/wallets" };
  } catch (e) {
    logger.error("removeEntryAction failed", { error: e instanceof Error ? e.message : String(e) });
    return { error: "Could not remove it. Check the server logs." };
  }
}

/**
 * Corrects a wrongly entered address or chain: the corrected entry is saved first, then the wrong one is removed.
 * Stored history belongs to the old address and is not carried over; a wallet keeps its label, own tags and notes.
 */
async function correct(formData: FormData): Promise<Outcome> {
  const { kind, id } = read(formData);
  const chain = String(formData.get("chain")) as Chain;
  if (!(CHAINS as readonly string[]).includes(chain)) return { error: "Unknown chain." };
  let address: string;
  try {
    address = normalizeAddress(chain, String(formData.get("address") ?? "").trim());
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Invalid address" };
  }
  try {
    if (kind === "token") {
      const repo = await getTokenRepository();
      const old = await repo.getToken(id);
      if (!old) return { error: "Not found." };
      if (old.chain === chain && old.address === address) return { error: "Nothing changed." };
      const res = await repo.intakeToken({ chain, address, source: "manual", actor: "user:tokens", reason: "Corrected address" });
      const removed = await repo.removeToken(id);
      await refreshTokenResearchById(res.token.id).catch(() => null);
      refresh();
      // A campaign keeps the old one: say so rather than pretend it is gone.
      return removed === "in_use" ? { error: IN_USE } : { go: `/tokens/${res.token.id}` };
    }
    const repo = await getRepository();
    const old = await repo.getWallet(id);
    if (!old) return { error: "Not found." };
    if (old.chain === chain && old.address === address) return { error: "Nothing changed." };
    const res = await repo.ingestDiscovery({ chain, address, source: "manual", reason: "Corrected address", isSynthetic: old.isSynthetic });
    if (res.walletCreated) {
      if (old.displayLabel) await repo.setLabel(res.walletId, old.displayLabel);
      for (const t of old.tags.filter((x) => x.origin === "user")) await repo.addTag(res.walletId, t.tag);
      for (const n of [...old.notes].reverse()) await repo.addNote(res.walletId, n.body);
      await repo.setFlags(res.walletId, { isWatchlisted: old.isWatchlisted, isMonitored: old.isMonitored });
    }
    await repo.removeWallet(id);
    refresh();
    return { go: `/wallets/${res.walletId}` };
  } catch (e) {
    logger.error("correctEntryAction failed", { error: e instanceof Error ? e.message : String(e) });
    return { error: "Could not save the correction. Check the server logs." };
  }
}
