import type { Trade } from "./analytics";
import type { RelationshipEdge } from "./relationships";
import { tokenResults } from "./token-analysis";

/**
 * Finds wallets that behave like one team, and grades each wallet's loaded trading record. Everything is calculated from
 * stored public data. One clue is never enough unless money moved between the wallets; none of it proves common ownership.
 */
export const TEAM_RULE = {
  /** Two first buys of one token this close together count as buying together. */
  coBuySeconds: 30,
  /** Buy sizes within this share of each other count as the same size. */
  sameSizePct: 2,
  /** An outside address touching more wallets than this behaves like a service and links nobody. */
  hubWallets: 12,
  /** Minimum score for a pair to be put in one team. */
  likely: 3,
  strong: 5,
} as const;

export interface IntelWallet {
  address: string;
  trades: readonly Trade[];
}

export type ClueKind = "direct" | "funder" | "sender" | "collector" | "co-buy" | "same-size";
export interface Clue { kind: ClueKind; weight: number; text: string }
export interface PairLink { a: string; b: string; score: number; level: "strong" | "likely"; clues: Clue[] }
export interface Team { members: string[]; level: "strong" | "likely"; pairs: PairLink[] }

const IGNORED_MINTS = new Set([
  "So11111111111111111111111111111111111111112",
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",
]);

export function firstBuys(trades: readonly Trade[]): Map<string, Trade> {
  const out = new Map<string, Trade>();
  for (const t of trades) {
    if (t.side !== "buy" || IGNORED_MINTS.has(t.tokenMint)) continue;
    const cur = out.get(t.tokenMint);
    if (!cur || t.blockTime < cur.blockTime) out.set(t.tokenMint, t);
  }
  return out;
}

const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

export function findTeams(
  wallets: readonly IntelWallet[],
  edges: readonly RelationshipEdge[],
  opts: { isService?: (address: string) => boolean; nameOf?: (address: string) => string; tokenName?: (mint: string) => string } = {},
): { teams: Team[]; hubs: string[] } {
  const isService = opts.isService ?? (() => false);
  const nameOf = opts.nameOf ?? short;
  const tokenName = opts.tokenName ?? short;
  const members = new Set(wallets.map((w) => w.address));
  const clues = new Map<string, Map<ClueKind, Clue>>();
  const add = (a: string, b: string, clue: Clue) => {
    if (a === b) return;
    const key = pairKey(a, b);
    const m = clues.get(key) ?? new Map<ClueKind, Clue>();
    // Each kind of clue counts once per pair, with its strongest wording.
    if ((m.get(clue.kind)?.weight ?? 0) < clue.weight) m.set(clue.kind, clue);
    clues.set(key, m);
  };

  const money = edges.filter((e) => (e.type === "funding" || e.type === "transfer") && e.from !== e.to);
  const sentTo = new Map<string, Map<string, boolean>>(); // outside sender -> member -> was first funder
  const receivedFrom = new Map<string, Set<string>>(); // outside collector -> members that sent to it
  for (const e of money) {
    if (isService(e.from) || isService(e.to)) continue;
    const from = members.has(e.from), to = members.has(e.to);
    if (from && to) {
      add(e.from, e.to, { kind: "direct", weight: 4, text: `${nameOf(e.from)} sent money to ${nameOf(e.to)}.` });
    } else if (to) {
      const m = sentTo.get(e.from) ?? new Map<string, boolean>();
      m.set(e.to, m.get(e.to) === true || e.type === "funding");
      sentTo.set(e.from, m);
    } else if (from) {
      receivedFrom.set(e.to, (receivedFrom.get(e.to) ?? new Set()).add(e.from));
    }
  }

  const hubs = new Set<string>();
  for (const [address, m] of [...sentTo]) if (m.size > TEAM_RULE.hubWallets) hubs.add(address);
  for (const [address, s] of receivedFrom) if (s.size > TEAM_RULE.hubWallets) hubs.add(address);

  const eachPair = <T>(list: readonly T[], fn: (a: T, b: T) => void) => {
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) fn(list[i]!, list[j]!);
  };
  for (const [source, m] of sentTo) {
    if (hubs.has(source)) continue;
    eachPair([...m.keys()], (a, b) => {
      const both = m.get(a)! && m.get(b)!;
      add(a, b, both
        ? { kind: "funder", weight: 4, text: `Both got their first observed money from ${nameOf(source)}.` }
        : { kind: "sender", weight: 2, text: `Both received money from ${nameOf(source)}.` });
    });
  }
  for (const [target, s] of receivedFrom) {
    if (hubs.has(target)) continue;
    eachPair([...s], (a, b) => add(a, b, { kind: "collector", weight: 2.5, text: `Both sent money to ${nameOf(target)}.` }));
  }

  // Buying the same token within seconds of each other.
  const byMint = new Map<string, { address: string; at: number; size: number; quote: string }[]>();
  for (const w of wallets) {
    for (const [mint, t] of firstBuys(w.trades)) {
      byMint.set(mint, [...(byMint.get(mint) ?? []), { address: w.address, at: Date.parse(t.blockTime) / 1000, size: t.quoteAmount, quote: t.quoteKind }]);
    }
  }
  const together = new Map<string, string[]>();
  const sameSize = new Map<string, string[]>();
  for (const [mint, list] of byMint) {
    list.sort((a, b) => a.at - b.at);
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length && list[j]!.at - list[i]!.at <= TEAM_RULE.coBuySeconds; j++) {
        const a = list[i]!, b = list[j]!;
        const key = pairKey(a.address, b.address);
        together.set(key, [...(together.get(key) ?? []), mint]);
        if (a.quote === b.quote && a.size > 0 && Math.abs(a.size - b.size) / a.size <= TEAM_RULE.sameSizePct / 100) {
          sameSize.set(key, [...(sameSize.get(key) ?? []), mint]);
        }
      }
    }
  }
  for (const [key, mints] of together) {
    const [a, b] = key.split("|") as [string, string];
    const names = mints.slice(0, 3).map(tokenName).join(", ");
    add(a, b, {
      kind: "co-buy",
      weight: mints.length >= 3 ? 4 : mints.length === 2 ? 3 : 1,
      text: `Bought ${mints.length} token${mints.length > 1 ? "s" : ""} within ${TEAM_RULE.coBuySeconds}s of each other (${names}).`,
    });
  }
  for (const [key, mints] of sameSize) {
    const [a, b] = key.split("|") as [string, string];
    add(a, b, { kind: "same-size", weight: mints.length >= 2 ? 2 : 1, text: `Used almost the same buy size at the same moment (${mints.length} token${mints.length > 1 ? "s" : ""}).` });
  }

  const pairs: PairLink[] = [];
  for (const [key, m] of clues) {
    const [a, b] = key.split("|") as [string, string];
    const list = [...m.values()].sort((x, y) => y.weight - x.weight);
    const score = list.reduce((n, c) => n + c.weight, 0);
    // Timing and size alone describe the same moment, so they need repetition across tokens.
    const repeated = (m.get("co-buy")?.weight ?? 0) >= 3;
    const moneyClue = list.some((c) => c.kind !== "co-buy" && c.kind !== "same-size");
    if (score < TEAM_RULE.likely || !(repeated || moneyClue)) continue;
    pairs.push({ a, b, score, clues: list, // Timing and size alone never count as strong: unrelated bots can move together.
      level: m.has("direct") || m.has("funder") || (score >= TEAM_RULE.strong && moneyClue) ? "strong" : "likely" });
  }
  pairs.sort((x, y) => y.score - x.score || x.a.localeCompare(y.a) || x.b.localeCompare(y.b));

  const parent = new Map<string, string>();
  const find = (a: string): string => {
    const p = parent.get(a) ?? a;
    return p === a ? a : find(p);
  };
  for (const p of pairs) parent.set(find(p.a), find(p.b));
  const groups = new Map<string, Set<string>>();
  for (const p of pairs) {
    const root = find(p.a);
    groups.set(root, (groups.get(root) ?? new Set()).add(p.a).add(p.b));
  }
  const teams = [...groups.values()].map((set): Team => {
    const inside = pairs.filter((p) => set.has(p.a));
    return { members: [...set].sort(), pairs: inside, level: inside.some((p) => p.level === "strong") ? "strong" : "likely" };
  });
  teams.sort((a, b) => b.members.length - a.members.length || a.members[0]!.localeCompare(b.members[0]!));
  return { teams, hubs: [...hubs].sort() };
}

export type TraderGrade = "consistent" | "repeat" | "single" | "fast-bot" | "net-loss" | "thin";

export const GRADE_TEXT: Record<TraderGrade, { label: string; help: string }> = {
  consistent: { label: "consistent", help: "At least 5 closed tokens, half or more ended higher, 2 or more large wins." },
  repeat: { label: "repeat winner", help: "2 or more large wins, but not yet enough closed tokens or a high enough win rate." },
  single: { label: "one big win", help: "A single large win. It can easily be luck." },
  "fast-bot": { label: "bot-like speed", help: "Most positions were sold within a minute. Very hard to follow by hand." },
  "net-loss": { label: "loses overall", help: "Has wins, but the closed trades added together lost money." },
  thin: { label: "not enough data", help: "No large win in the loaded history." },
};

const GRADE_ORDER: TraderGrade[] = ["consistent", "repeat", "single", "fast-bot", "net-loss", "thin"];
export const gradeRank = (g: TraderGrade) => GRADE_ORDER.indexOf(g);

export interface TraderRecord {
  grade: TraderGrade;
  closed: number;
  wins: number;
  /** Share of closed tokens that ended higher, 0-100. */
  winRate: number | null;
  /** Sum of realized results in SOL over closed tokens (USD-priced trades are not added in). */
  netSol: number | null;
  medianHoldMinutes: number | null;
}

export function judgeTrader(trades: readonly Trade[]): TraderRecord {
  const results = tokenResults(trades).filter((r) => !IGNORED_MINTS.has(r.mint));
  const done = results.filter((r) => r.verdict === "winner" || r.verdict === "gain" || r.verdict === "loss");
  const wins = done.filter((r) => r.verdict === "winner").length;
  const up = done.filter((r) => r.verdict !== "loss").length;
  const sol = done.filter((r) => r.pnlSol !== null);
  const netSol = sol.length ? sol.reduce((n, r) => n + r.pnlSol!, 0) : null;

  const holds: number[] = [];
  const buys = firstBuys(trades);
  for (const [mint, buy] of buys) {
    const sell = trades.filter((t) => t.tokenMint === mint && t.side === "sell" && t.blockTime >= buy.blockTime).map((t) => Date.parse(t.blockTime)).sort((a, b) => a - b)[0];
    if (sell !== undefined) holds.push((sell - Date.parse(buy.blockTime)) / 60_000);
  }
  holds.sort((a, b) => a - b);
  const mid = holds.length >> 1;
  const median = holds.length ? (holds.length % 2 ? holds[mid]! : (holds[mid - 1]! + holds[mid]!) / 2) : null;
  const winRate = done.length ? (up / done.length) * 100 : null;

  let grade: TraderGrade;
  if (holds.length >= 3 && median !== null && median < 1) grade = "fast-bot";
  else if (wins === 0) grade = "thin";
  else if (netSol !== null && netSol < 0) grade = "net-loss";
  // EVM trades have no SOL figure; the chain coin's net result decides instead.
  else if (netSol === null && done.reduce((n, r) => n + (r.pnlNative ?? 0), 0) < 0) grade = "net-loss";
  else if (wins >= 2 && done.length >= 5 && winRate! >= 50) grade = "consistent";
  else grade = wins >= 2 ? "repeat" : "single";

  return { grade, closed: done.length, wins, winRate, netSol, medianHoldMinutes: median };
}

export interface NextToken { mint: string; wallets: string[]; lastBoughtAt: string }

/** Tokens that several of the given wallets bought and that are not analyzed yet: the next places to look. */
export function suggestTokens(wallets: readonly IntelWallet[], known: ReadonlySet<string>, limit = 8): NextToken[] {
  const found = new Map<string, NextToken>();
  for (const w of wallets) {
    for (const [mint, t] of firstBuys(w.trades)) {
      if (known.has(mint)) continue;
      const cur = found.get(mint) ?? { mint, wallets: [], lastBoughtAt: t.blockTime };
      cur.wallets.push(w.address);
      if (t.blockTime > cur.lastBoughtAt) cur.lastBoughtAt = t.blockTime;
      found.set(mint, cur);
    }
  }
  return [...found.values()]
    .filter((t) => t.wallets.length >= 2)
    .sort((a, b) => b.wallets.length - a.wallets.length || b.lastBoughtAt.localeCompare(a.lastBoughtAt) || a.mint.localeCompare(b.mint))
    .slice(0, limit);
}
