/** Wallets with recorded wins on at least two different tokens. */
export function repeatWinners(events: readonly { address: string; event: { metadata?: Record<string, unknown> | null } }[]): string[] {
  const mints = new Map<string, Set<string>>();
  for (const e of events) mints.set(e.address, (mints.get(e.address) ?? new Set()).add(String(e.event.metadata?.mint ?? "")));
  return [...mints].filter(([, s]) => s.size >= 2).map(([a]) => a);
}
