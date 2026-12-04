import { Suspense, type ReactNode } from "react";
import { T } from "./t";

/** The part of a page that can be refreshed in place (see live-links.tsx). */
/** `router`: the part holds interactive pieces, so it is rendered again by React instead of swapped as HTML. */
export function LiveRegion({ id, children, className, mode = "html" }: { id: string; children: ReactNode; className?: string; mode?: "html" | "router" }) {
  return <div data-live-region={id} data-live-mode={mode} className={className}>{children}</div>;
}

/** Placeholder card while a part of the page is read. */
export function SectionSkeleton({ title }: { title: string }) {
  return (
    <section className="card card-pad space-y-2" aria-busy="true">
      <h2 className="text-sm font-semibold"><T s={title} /></h2>
      <div className="space-y-2" aria-hidden="true">
        <div className="h-3 w-2/3 animate-pulse rounded bg-line" />
        <div className="h-3 w-1/2 animate-pulse rounded bg-line" />
        <div className="h-3 w-3/5 animate-pulse rounded bg-line" />
      </div>
      <p className="text-xs text-muted"><T s={"Loading…"} /></p>
    </section>
  );
}

/**
 * On a normal visit each part streams in by itself while the rest of the page is already shown. On a refresh of one part
 * (`live`), the answer is awaited so the whole region comes back as finished HTML.
 */
export function Defer({ live, title, children }: { live: boolean; title: string; children: ReactNode }) {
  return live ? <>{children}</> : <Suspense fallback={<SectionSkeleton title={title} />}>{children}</Suspense>;
}
