export default function Loading() {
  return (
    <div className="space-y-3" role="status" aria-label="Loading discovery history">
      <div className="h-8 w-56 animate-pulse rounded-lg bg-raised" />
      <div className="h-48 animate-pulse rounded-xl bg-panel" />
      <div className="h-48 animate-pulse rounded-xl bg-panel" />
    </div>
  );
}
