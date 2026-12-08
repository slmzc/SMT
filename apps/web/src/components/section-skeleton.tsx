/** Shown for one section while it is read; the rest of the page stays as it was. */
export function SectionSkeleton({ lines = 4 }: { lines?: number }) {
  return (
    <div className="card card-pad animate-pulse space-y-3" aria-busy="true">
      <div className="h-4 w-40 rounded bg-raised" />
      {Array.from({ length: lines }, (_, i) => <div key={i} className="h-3 rounded bg-raised" style={{ width: `${92 - i * 12}%` }} />)}
    </div>
  );
}
