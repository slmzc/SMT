import Link from "next/link";
import { RADAR_NAV, type RadarNavKey } from "@/lib/radar-nav";

export function RadarNav({ active }: { active: RadarNavKey }) {
  return (
    <nav aria-label="Radar sections" className="mb-4 flex gap-1 overflow-x-auto border-b border-line">
      {RADAR_NAV.map((n) => (
        <Link key={n.key} href={n.href} aria-current={n.key === active ? "page" : undefined} className={`inline-flex min-h-11 items-center whitespace-nowrap px-3 text-sm ${n.key === active ? "border-b-2 border-accent font-medium" : "text-muted"}`}>
          {n.label}
        </Link>
      ))}
    </nav>
  );
}
