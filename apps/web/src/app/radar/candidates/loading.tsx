export default function Loading() {
  return (
    <div className="space-y-3" role="status" aria-label="Loading candidates">
      <div className="h-8 w-56 animate-pulse rounded-lg bg-raised" />
      <div className="h-24 animate-pulse rounded-xl bg-panel" />
      <div className="h-64 animate-pulse rounded-xl bg-panel" />
    </div>
  );
}
