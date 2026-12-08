"use client";

import { useRouter } from "next/navigation";
import { useTransition, type ReactNode } from "react";

/**
 * A link that changes the page in place: only what depends on the new address is redrawn, the rest stays on screen.
 * Without script, or with a modified click, it is an ordinary link.
 */
export function LiveLink({ href, className, title, children }: { href: string; className?: string; title?: string; children: ReactNode }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <a
      href={href}
      className={className}
      title={title}
      aria-busy={pending}
      onClick={(e) => {
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        start(() => router.replace(href, { scroll: false }));
      }}
    >
      {children}
      {pending ? <span aria-hidden className="ml-1 inline-block h-3 w-3 animate-spin rounded-full border-2 border-current border-t-transparent align-[-2px]" /> : null}
    </a>
  );
}
