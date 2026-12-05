import type { ReactNode } from "react";
import { Badge } from "@/components/ui";

/** The profile header of a followed entity: a name, what kind of thing it is, how many addresses, its total value, then a table of what it holds. */
export function EntityCard({ name, badge, addressCount, value, tags, subtitle, children, search }: {
  search?: string; name: ReactNode; badge: string; addressCount?: number; value: string | null; tags?: ReactNode[]; subtitle?: ReactNode; children?: ReactNode;
}) {
  return (
    <article className="card overflow-hidden" data-card data-search={search?.toLowerCase()}>
      <header className="space-y-2 border-b border-line p-4">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-lg font-semibold tracking-tight sm:text-xl">{name}</h3>
          <Badge tone="info">{badge}</Badge>
          {addressCount ? <Badge>{addressCount} {addressCount === 1 ? "address" : "addresses"}</Badge> : null}
        </div>
        <p className="text-2xl font-semibold tabular-nums sm:text-3xl">{value ?? "—"}</p>
        {tags?.length ? <div className="flex flex-wrap gap-1.5">{tags.map((x, i) => <span key={i}>{x}</span>)}</div> : null}
        {subtitle ? <p className="text-xs text-muted">{subtitle}</p> : null}
      </header>
      {children ? <div className="overflow-x-auto p-4 pt-3">{children}</div> : null}
    </article>
  );
}
