import type { RelationshipEdge } from "./relationships";

/**
 * Deterministic "bubble" layout of a set of wallets and the money links between them. Each connected group is one bubble.
 * A shared third address (e.g. a common funder) joins a group; known services (exchanges...) are drawn but never join
 * wallets, because unrelated people use them. A link is evidence of contact, never proof of one owner.
 */
export type LinkStyle = "money" | "funding" | "same-time" | "behaviour";
export interface NetworkMember { address: string; firstBuyAt?: string | null }
export interface NetworkNode { address: string; x: number; y: number; kind: "member" | "shared" | "service"; group: number | null; dev?: boolean }
export interface NetworkLink { from: string; to: string; style: LinkStyle; directed: boolean; totalSol: number | null; count: number; note?: string; firstAt?: string; lastAt?: string }
export interface NetworkGroup { index: number; x: number; y: number; r: number; members: string[]; shared: string[]; sentences: string[] }
export interface Network { width: number; height: number; nodes: NetworkNode[]; links: NetworkLink[]; groups: NetworkGroup[]; unlinked: number }

const WIDTH = 900;

export function buildNetwork(
  members: readonly NetworkMember[],
  edges: readonly RelationshipEdge[],
  opts: {
    isService?: (address: string) => boolean;
    nameOf?: (address: string) => string;
    /** Addresses that created a token; marked in the drawing. */
    isDev?: (address: string) => boolean;
    /** Pairs of members already judged to act together (see `findTeams`); drawn dashed and joined in one bubble. */
    pairs?: ReadonlyArray<{ a: string; b: string; note: string }>;
  } = {},
): Network {
  const isService = opts.isService ?? (() => false);
  const nameOf = opts.nameOf ?? ((a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`);
  const memberSet = new Set(members.map((m) => m.address));
  const usable = edges.filter((e) => e.type !== "shared_token" && e.type !== "shared_counterparty" && e.from !== e.to && (memberSet.has(e.from) || memberSet.has(e.to)));
  // An outside address matters only when it touches at least two members.
  const touches = new Map<string, Set<string>>();
  for (const e of usable) {
    for (const [a, b] of [[e.from, e.to], [e.to, e.from]] as const) {
      if (!memberSet.has(a) && memberSet.has(b)) touches.set(a, (touches.get(a) ?? new Set()).add(b));
    }
  }
  const outside = [...touches].filter(([, s]) => s.size >= 2).map(([a]) => a).sort();
  const shown = new Set([...memberSet, ...outside]);

  const merged = new Map<string, NetworkLink>();
  for (const e of usable) {
    if (!shown.has(e.from) || !shown.has(e.to)) continue;
    const key = `${e.from}>${e.to}`;
    const cur = merged.get(key);
    const style: LinkStyle = e.type === "funding" || cur?.style === "funding" ? "funding" : "money";
    // Both rows of one pair (funding + transfer) can describe the same transaction: take the larger, never the sum.
    const totalSol = Math.max(cur?.totalSol ?? 0, e.totalSol ?? 0) || null;
    const firstAt = cur?.firstAt && cur.firstAt < e.firstSeen ? cur.firstAt : e.firstSeen;
    const lastAt = cur?.lastAt && cur.lastAt > e.lastSeen ? cur.lastAt : e.lastSeen;
    merged.set(key, { from: e.from, to: e.to, style, directed: true, totalSol, count: Math.max(cur?.count ?? 0, e.evidenceCount), firstAt, lastAt });
  }
  const links = [...merged.values()].sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to));

  const parent = new Map<string, string>([...shown].map((a) => [a, a]));
  const find = (a: string): string => (parent.get(a) === a ? a : find(parent.get(a)!));
  for (const l of links) {
    if (isService(l.from) || isService(l.to)) continue;
    parent.set(find(l.from), find(l.to));
  }
  for (const p of opts.pairs ?? []) {
    if (!memberSet.has(p.a) || !memberSet.has(p.b) || isService(p.a) || isService(p.b)) continue;
    parent.set(find(p.a), find(p.b));
    // A money arrow already says it; only add a dashed line where no money moved between the two.
    if (!links.some((l) => (l.from === p.a && l.to === p.b) || (l.from === p.b && l.to === p.a))) {
      links.push({ from: p.a, to: p.b, style: "behaviour", directed: false, totalSol: null, count: 1, note: p.note });
    }
  }
  const sets = new Map<string, string[]>();
  for (const a of [...shown].sort()) if (!isService(a)) sets.set(find(a), [...(sets.get(find(a)) ?? []), a]);
  const grouped = [...sets.values()]
    .filter((g) => g.filter((a) => memberSet.has(a)).length >= 2)
    .sort((a, b) => b.length - a.length || a[0]!.localeCompare(b[0]!));

  const nodes: NetworkNode[] = [];
  const groups: NetworkGroup[] = [];
  const placed = new Set<string>();
  let x = 20, y = 30, rowH = 0;
  grouped.forEach((list, index) => {
    const inner = list.filter((a) => !memberSet.has(a));
    const ring = list.filter((a) => memberSet.has(a));
    const ringR = Math.max(70, (ring.length * 78) / (2 * Math.PI));
    const r = ringR + 55;
    if (x + 2 * r > WIDTH - 20 && x > 20) {
      x = 20;
      y += rowH + 30;
      rowH = 0;
    }
    const cx = x + r, cy = y + r;
    ring.forEach((a, i) => {
      const t = (2 * Math.PI * i) / ring.length - Math.PI / 2 + (ring.length === 2 ? Math.PI / 2 : 0);
      nodes.push({ address: a, kind: "member", group: index, x: cx + ringR * Math.cos(t), y: cy + ringR * Math.sin(t) });
    });
    inner.forEach((a, i) => {
      const t = (2 * Math.PI * i) / inner.length;
      const off = inner.length === 1 ? 0 : ringR * 0.45;
      nodes.push({ address: a, kind: "shared", group: index, x: cx + off * Math.cos(t), y: cy + off * Math.sin(t) });
    });
    for (const a of list) placed.add(a);

    const sentences: string[] = [];
    const out = new Map<string, string[]>();
    for (const l of links) if (l.directed && list.includes(l.from) && list.includes(l.to)) out.set(l.from, [...(out.get(l.from) ?? []), l.to]);
    for (const [from, tos] of [...out].sort((a, b) => b[1].length - a[1].length)) {
      const mine = links.filter((l) => l.from === from && tos.includes(l.to));
      const sol = mine.reduce((n, l) => n + (l.totalSol ?? 0), 0);
      const funded = mine.filter((l) => l.style === "funding").length;
      sentences.push(
        tos.length > 1
          ? `${nameOf(from)} sent money to ${tos.length} wallets in this group${sol ? ` (${sol.toFixed(2)} SOL)` : ""}${funded > 1 ? `, and was the first observed funder of ${funded}` : ""}.`
          : `${nameOf(from)} sent money to ${nameOf(tos[0]!)}${sol ? ` (${sol.toFixed(2)} SOL)` : ""}.`,
      );
    }
    groups.push({ index, x: cx, y: cy, r, members: ring, shared: inner, sentences: sentences.slice(0, 6) });
    x += 2 * r + 25;
    rowH = Math.max(rowH, 2 * r);
  });
  y = grouped.length ? y + rowH + 45 : 40;

  const services = [...shown].filter((a) => isService(a) && links.some((l) => l.from === a || l.to === a)).sort();
  const lonely = members.map((m) => m.address).filter((a) => !placed.has(a) && !services.includes(a));
  const PER = 8;
  [...services, ...lonely].forEach((a, i) => {
    nodes.push({ address: a, kind: isService(a) ? "service" : "member", group: null, x: 60 + (i % PER) * 111, y: y + 20 + Math.floor(i / PER) * 70 });
  });
  const rest = services.length + lonely.length;
  const height = rest ? y + Math.ceil(rest / PER) * 70 + 20 : y - 15;

  // Wallets whose first buy has the same block time: a weak hint (bots often do), drawn but never used to group.
  const byTime = new Map<string, string[]>();
  for (const m of members) if (m.firstBuyAt) byTime.set(m.firstBuyAt, [...(byTime.get(m.firstBuyAt) ?? []), m.address]);
  for (const list of byTime.values()) {
    for (let i = 1; i < list.length; i++) links.push({ from: list[i - 1]!, to: list[i]!, style: "same-time", directed: false, totalSol: null, count: 1 });
  }
  if (opts.isDev) for (const n of nodes) if (opts.isDev(n.address)) n.dev = true;
  return { width: WIDTH, height: Math.max(height, 120), nodes, links, groups, unlinked: lonely.length };
}
