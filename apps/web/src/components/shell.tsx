"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { MODULES } from "@/lib/modules";
import { LangToggle, useT } from "./lang";
import { ThemeToggle } from "./theme-toggle";
import { SearchBox } from "./search-box";
import { Toaster } from "./toaster";

/** The everyday pages, in order. Every other module stays reachable under "Advanced". */
const EVERYDAY = ["", "trending", "explore", "perps", "bitcoin", "winners", "tokens", "wallets", "activity", "backtesting", "alerts", "settings"];

function NavList({ onNavigate }: { onNavigate?: () => void }) {
  const path = usePathname();
  const t = useT();
  const active = (slug: string) => (slug === "" ? path === "/" : path === `/${slug}` || path.startsWith(`/${slug}/`));
  const main = EVERYDAY.flatMap((slug) => MODULES.filter((m) => m.slug === slug));
  const more = MODULES.filter((m) => !EVERYDAY.includes(m.slug));
  const inMore = more.some((m) => active(m.slug));
  const list = (items: typeof MODULES) => (
    <ul className="space-y-0.5">
      {items.map((m) => (
        <li key={m.slug}>
          <Link
            href={`/${m.slug}`}
            onClick={onNavigate}
            aria-current={active(m.slug) ? "page" : undefined}
            className={`flex min-h-9 items-center justify-between gap-2 rounded-lg px-3 text-sm transition ${
              active(m.slug) ? "bg-accent/15 font-medium text-accent" : "text-fg/85 hover:bg-raised"
            }`}
          >
            <span>{t(m.title)}</span>
            {m.status === "planned" ? <span className="text-[10px] font-medium text-muted">{m.milestone}</span> : null}
          </Link>
        </li>
      ))}
    </ul>
  );
  return (
    <nav aria-label="Main" className="space-y-4">
      {list(main)}
      {/* Open while one of its pages is showing, so the current page is never hidden in the menu. */}
      <details key={String(inMore)} open={inMore || undefined} className="[&[open]>summary>span]:rotate-180">
        <summary className="flex min-h-9 cursor-pointer items-center justify-between rounded-lg px-3 text-[11px] font-semibold uppercase tracking-wider text-muted hover:bg-raised [&::-webkit-details-marker]:hidden">
          {t("Advanced")}<span aria-hidden className="text-sm">{"▾"}</span>
        </summary>
        {list(more)}
      </details>
    </nav>
  );
}

export interface ShellVersion {
  label: string; // "v0.3.0"
  sub?: string | null; // in-progress sub-milestone, e.g. "M4.2"
  title: string; // tooltip: milestone / environment / commit
}

function Brand({ version }: { version: ShellVersion }) {
  return (
    <Link href="/" className="flex items-center gap-2.5 px-3" aria-label={`SMR 2.0 ${version.label}${version.sub ? ` ${version.sub}` : ""} — home`}>
      <span aria-hidden className="grid h-8 w-8 place-items-center rounded-lg bg-accent/15 text-sm font-bold text-accent">R</span>
      <span className="leading-tight">
        <span className="flex items-center gap-1.5">
          <span className="text-sm font-semibold tracking-wide">SMR 2.0</span>
          <span
            data-testid="app-version"
            title={version.title}
            className="rounded-md border border-accent/40 bg-accent/10 px-1.5 py-px font-mono text-[10px] font-semibold leading-4 text-accent"
          >
            {version.label}
          </span>
          {version.sub ? (
            <span
              data-testid="app-sub-version"
              title={`Sub-milestone ${version.sub} (in progress toward the next release)`}
              className="rounded-md border border-line bg-raised px-1.5 py-px font-mono text-[10px] font-semibold leading-4 text-muted"
            >
              {version.sub}
            </span>
          ) : null}
        </span>
        <span className="block text-[10px] text-muted">Autonomous Smart Money Radar</span>
      </span>
    </Link>
  );
}

export function Shell({ children, footer, version }: { children: ReactNode; footer: ReactNode; version: ShellVersion }) {
  const [open, setOpen] = useState(false);
  const path = usePathname();
  const t = useT();
  useEffect(() => setOpen(false), [path]);
  // "/" jumps to the search box, as on most sites (not while typing somewhere).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey || (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable))) return;
      const box = document.querySelector<HTMLInputElement>("#home-search input, #top-search input, input[type=search]");
      if (box) { e.preventDefault(); box.focus(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[250px_1fr]">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-lg focus:bg-accent focus:px-3 focus:py-2 focus:text-onaccent">
        {t("Skip to content")}
      </a>

      <aside className="sticky top-0 hidden h-dvh flex-col gap-6 overflow-y-auto border-r border-line bg-panel py-5 lg:flex">
        <Brand version={version} />
        <div className="flex-1 px-2"><NavList /></div>
        <div className="flex gap-2 px-4">
          <ThemeToggle />
          <LangToggle />
        </div>
        <div className="px-4 text-[11px] text-muted">{footer}</div>
      </aside>

      <div className="min-w-0">
        <header className="sticky top-0 z-30 flex items-center justify-between border-b border-line bg-panel/95 px-4 py-2.5 backdrop-blur lg:hidden">
          <Brand version={version} />
          <div className="flex items-center gap-2">
            <ThemeToggle />
            <LangToggle />
            <button
              type="button"
              className="btn"
              aria-expanded={open}
              aria-controls="mobile-nav"
              onClick={() => setOpen((o) => !o)}
            >
              {open ? t("Close") : t("Menu")}
            </button>
          </div>
        </header>
        {open ? (
          <div id="mobile-nav" className="fixed inset-x-0 bottom-0 top-[53px] z-20 overflow-y-auto bg-panel px-2 py-4 lg:hidden">
            <NavList onNavigate={() => setOpen(false)} />
            <div className="mt-6 px-3 text-[11px] text-muted">{footer}</div>
          </div>
        ) : null}
        <main id="main" className="mx-auto w-full max-w-7xl px-4 py-5 sm:px-6 sm:py-7">
          {path === "/" || path === "/search" || path === "/explore" ? null : <div className="mb-4"><SearchBox id="top-search" key={path} /></div>}
          {children}
        </main>
      </div>
      <Toaster />
    </div>
  );
}
