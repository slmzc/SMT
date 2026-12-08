"use client";

import { useState } from "react";
import { CHAINS, CHAIN_NAMES, type Chain, type TokenGroupWithMembers } from "@smia/shared";
import { ChainMark } from "./chain-tag";
import { ActionForm } from "./action-form";
import { linkCrossChainAction, linkExistingTokenAction, unlinkFromGroupAction } from "@/app/tokens/actions";
import { useT } from "./lang";
import Link from "next/link";
import { shortAddress } from "@smia/shared";
import { Badge } from "./ui";

interface Suggestion {
  tokenId: string;
  chain: Chain;
  address: string;
  symbol: string;
  basis: string;
}

interface Props {
  tokenId: string;
  currentChain: Chain;
  group: TokenGroupWithMembers | null;
  /** Name-symbol matches that were NOT auto-grouped — user reviews these */
  suggestions?: Suggestion[];
}

export function CrossChainLinkForm({ tokenId, currentChain, group, suggestions = [] }: Props) {
  const t = useT();
  const [mode, setMode] = useState<"closed" | "new" | "search">("closed");
  const availableChains = CHAINS.filter((c) => c !== currentChain);
  const linkedChains = new Set(group?.members.map((m) => m.chain) ?? []);

  return (
    <section className="card card-pad space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-sm font-semibold">{t("Cross-chain contracts")}</h2>
        <Badge tone="accent">🔗</Badge>
        {group ? (
          <span className="text-xs text-muted">
            {group.members.length} {t("networks")}
          </span>
        ) : null}
      </div>

      {/* Existing group members */}
      {group && group.members.length > 1 ? (
        <div className="rounded-xl border border-line/40 overflow-hidden">
          <ul className="divide-y divide-line/40">
            {group.members.map((m) => {
              const isCurrent = m.tokenId === tokenId;
              return (
                <li key={m.tokenId} className={`flex items-center gap-3 px-3 py-2.5 text-sm transition-colors ${isCurrent ? "bg-accent/5" : "hover:bg-raised/30"}`}>
                  <ChainMark chain={m.chain} size={20} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="font-medium">{CHAIN_NAMES[m.chain]}</span>
                      {isCurrent ? <Badge tone="info">{t("current")}</Badge> : null}
                    </div>
                    <span className="font-mono text-xs text-muted">{shortAddress(m.address, 8, 6)}</span>
                  </div>
                  {!isCurrent ? (
                    <div className="flex items-center gap-2">
                      <Link href={`/tokens/${m.tokenId}`} className="btn btn-sm">{t("View")}</Link>
                      <ActionForm action={unlinkFromGroupAction} quiet>
                        <input type="hidden" name="tokenId" value={m.tokenId} />
                        <input type="hidden" name="parentTokenId" value={tokenId} />
                        <button type="submit" className="btn btn-sm text-red-400 hover:text-red-300" title={t("Remove from group")}>✕</button>
                      </ActionForm>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      ) : (
        <p className="text-xs text-muted">{t("No cross-chain contracts linked yet. Add the same token's contract from another network below.")}</p>
      )}

      {/* Suggestions: name-symbol matches not auto-grouped */}
      {suggestions.length > 0 ? (
        <div className="rounded-xl border border-yellow-500/20 bg-yellow-500/5 p-3 space-y-2">
          <div className="flex items-center gap-2">
            <span className="text-sm">💡</span>
            <span className="text-xs font-medium text-yellow-400">{t("Possible matches found")}</span>
            <Badge tone="warn">{suggestions.length}</Badge>
          </div>
          <p className="text-xs text-muted">{t("These tokens have the same name but may be different coins. Link only if they are the same token on different networks.")}</p>
          <ul className="space-y-1.5">
            {suggestions.map((s) => (
              <li key={s.tokenId} className="flex items-center gap-3 rounded-lg border border-line/30 bg-raised/20 px-3 py-2 text-sm">
                <ChainMark chain={s.chain} size={18} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="font-medium">{s.symbol}</span>
                    <span className="text-xs text-muted">· {CHAIN_NAMES[s.chain]}</span>
                  </div>
                  <span className="font-mono text-[11px] text-muted">{shortAddress(s.address, 6, 4)}</span>
                  <span className="ml-2 text-[11px] text-muted/60">({s.basis})</span>
                </div>
                <div className="flex items-center gap-2">
                  <Link href={`/tokens/${s.tokenId}`} className="btn btn-sm text-xs">{t("View")}</Link>
                  <ActionForm action={linkExistingTokenAction} quiet>
                    <input type="hidden" name="parentTokenId" value={tokenId} />
                    <input type="hidden" name="siblingTokenId" value={s.tokenId} />
                    <button type="submit" className="btn btn-sm btn-primary text-xs">✓ {t("Link")}</button>
                  </ActionForm>
                </div>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {/* Chain quick-status (which chains are linked) */}
      {group && group.members.length > 1 ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] text-muted mr-1">{t("Linked on")}:</span>
          {group.members.map((m) => (
            <span key={m.chain} className="inline-flex items-center gap-1 rounded-lg border border-good/20 bg-good/5 px-2 py-0.5 text-[11px] text-good">
              <ChainMark chain={m.chain} size={12} />
              {CHAIN_NAMES[m.chain]}
            </span>
          ))}
        </div>
      ) : null}

      {/* Add buttons */}
      {mode === "closed" ? (
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => setMode("new")}
            className="btn btn-sm flex items-center gap-1.5 text-accent hover:text-accent/80"
          >
            <span className="text-lg leading-none">+</span>
            {t("Add contract from another network")}
          </button>
          <button
            onClick={() => setMode("search")}
            className="btn btn-sm flex items-center gap-1.5 text-muted hover:text-fg"
          >
            <span>🔍</span>
            {t("Link existing token")}
          </button>
        </div>
      ) : null}

      {/* New contract form */}
      {mode === "new" ? (
        <div className="rounded-xl border border-line/60 bg-raised/40 p-3 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium">{t("Link cross-chain contract")}</span>
            <button onClick={() => setMode("closed")} className="text-xs text-muted hover:text-fg">✕</button>
          </div>
          <ActionForm action={linkCrossChainAction}>
            <input type="hidden" name="parentTokenId" value={tokenId} />
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-[auto_1fr_auto]">
              <div>
                <label className="label mb-1 block">{t("Network")}</label>
                <select name="chain" className="input w-full sm:w-auto" defaultValue="">
                  <option value="" disabled>{t("Select network")}</option>
                  {availableChains
                    .filter((c) => !linkedChains.has(c))
                    .map((c) => (
                      <option key={c} value={c}>{CHAIN_NAMES[c]}</option>
                    ))}
                </select>
              </div>
              <div>
                <label className="label mb-1 block">{t("Contract address")}</label>
                <input
                  name="address"
                  type="text"
                  className="input w-full font-mono text-xs"
                  placeholder="0x... or base58..."
                  required
                />
              </div>
              <div className="flex items-end">
                <button type="submit" className="btn btn-primary whitespace-nowrap">
                  {t("Link")}
                </button>
              </div>
            </div>
          </ActionForm>
          <p className="text-xs text-muted">{t("The contract will be added as a tracked token and linked to this token's cross-chain group.")}</p>
        </div>
      ) : null}

      {/* Search existing token form */}
      {mode === "search" ? (
        <div className="rounded-xl border border-line/60 bg-raised/40 p-3 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium">{t("Link an existing tracked token")}</span>
            <button onClick={() => setMode("closed")} className="text-xs text-muted hover:text-fg">✕</button>
          </div>
          <ActionForm action={linkExistingTokenAction}>
            <input type="hidden" name="parentTokenId" value={tokenId} />
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_auto]">
              <div>
                <label className="label mb-1 block">{t("Token ID of the token to link")}</label>
                <input
                  name="siblingTokenId"
                  type="text"
                  className="input w-full font-mono text-xs"
                  placeholder={t("Paste the other token's ID from its detail page")}
                  required
                />
              </div>
              <div className="flex items-end">
                <button type="submit" className="btn btn-primary whitespace-nowrap">
                  {t("Link")}
                </button>
              </div>
            </div>
          </ActionForm>
          <p className="text-xs text-muted">{t("Open the other token's detail page, copy its ID, and paste it here to link them together.")}</p>
        </div>
      ) : null}
    </section>
  );
}
