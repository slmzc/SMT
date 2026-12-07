import Link from "next/link";
import { getT } from "@/lib/lang-server";

const TASKS = [
  { href: "/wallets", icon: "👛", title: "Check a wallet", text: "Add an address, load its trades and see its connections as a picture.", gradient: "from-accent/10 to-accent2/5" },
  { href: "/tokens", icon: "🪙", title: "Check a token", text: "Add a token: its early buyers and winning wallets are found for you.", gradient: "from-accent2/10 to-good/5" },
  { href: "/relationships", icon: "🕸️", title: "See who is connected", text: "A map of which address sent money to which.", gradient: "from-good/8 to-accent/5" },
  { href: "/activity", icon: "📡", title: "Follow live trades", text: "Watch what your chosen wallets buy and sell.", gradient: "from-warn/8 to-accent/5" },
];

export async function QuickNav() {
  const t = await getT();
  return (
    <section aria-label={t("What do you want to do?")} className="stagger mb-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {TASKS.map((task) => (
        <Link key={task.href} href={task.href} className="nav-card group">
          <div className={`absolute inset-0 bg-gradient-to-br ${task.gradient} opacity-0 transition-opacity duration-300 group-hover:opacity-100`} />
          <div className="relative">
            <div className="flex items-center justify-between">
              <div className="nav-icon" aria-hidden>{task.icon}</div>
              <span className="text-muted/40 transition-all duration-300 group-hover:text-accent group-hover:translate-x-1">→</span>
            </div>
            <div className="mt-3 font-semibold text-fg">{t(task.title)}</div>
            <p className="mt-1 text-xs text-muted leading-relaxed">{t(task.text)}</p>
          </div>
        </Link>
      ))}
    </section>
  );
}
