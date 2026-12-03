"use server";

/*
 * Actions of the profile page. None of them calls revalidatePath: with it, the call sometimes did not settle in the
 * browser. The form reloads the page itself, and the page is always drawn fresh.
 */
import { CHAINS, isValidAddress, noteSchema, tagSchema, type Chain } from "@smia/shared";
import { getConfig, getRepository } from "@/lib/repository";

const text = (data: FormData, key: string, max: number) => String(data.get(key) ?? "").replace(/[\u0000-\u0008\u000b-\u001f\p{Cf}]/gu, "").trim().slice(0, max);
const walletId = (data: FormData) => {
  const id = text(data, "id", 80);
  if (!/^[\w-]+$/.test(id)) throw new Error("Invalid wallet.");
  return id;
};

export async function nameEntityAction(data: FormData): Promise<void> {
  const address = text(data, "address", 64);
  const asked = text(data, "chain", 20);
  const chain: Chain = CHAINS.find((c) => c === asked) ?? "solana";
  if (!isValidAddress(chain, address)) throw new Error("Invalid address.");
  const label = text(data, "label", 80).replace(/\s+/g, " ") || null;
  const repo = await getRepository();
  let wallet = await repo.findWallet(chain, address);
  if (!wallet && label) {
    await repo.ingestDiscovery({ chain, address, source: "manual", reason: "Named on its profile", dedupeKey: "named", seenAt: new Date().toISOString(), isSynthetic: getConfig().mode === "demo" });
    wallet = await repo.findWallet(chain, address);
  }
  if (wallet) await repo.setLabel(wallet.id, label);
}

export async function followAction(data: FormData): Promise<void> {
  await (await getRepository()).setFlags(walletId(data), { isWatchlisted: data.get("value") === "true" });
}

export async function addTagAction(data: FormData): Promise<void> {
  const tag = tagSchema.safeParse(data.get("tag"));
  if (tag.success) await (await getRepository()).addTag(walletId(data), tag.data);
}

export async function removeTagAction(data: FormData): Promise<void> {
  await (await getRepository()).removeTag(walletId(data), tagSchema.parse(data.get("tag")));
}

export async function addNoteAction(data: FormData): Promise<void> {
  const note = noteSchema.safeParse(data.get("body"));
  if (note.success) await (await getRepository()).addNote(walletId(data), note.data);
}
