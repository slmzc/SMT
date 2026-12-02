import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getModule } from "@/lib/modules";
import { Badge, Notice, PageHeader } from "@/components/ui";
import { T } from "@/components/t";

// Unknown addresses end in notFound() below. Rendered per request: the layout reads the language cookie, and a statically
// generated route that reads cookies answers 500 instead of "not found".
export const dynamic = "force-dynamic";
export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const m = getModule((await params).slug);
  return { title: m?.title ?? "Not found" };
}

export default async function PlannedModulePage({ params }: { params: Promise<{ slug: string }> }) {
  const m = getModule((await params).slug);
  if (!m || m.status !== "planned") notFound();
  return (
    <>
      <PageHeader title={m.title} subtitle={m.purpose} actions={<Badge tone="accent">Planned · {m.milestone}</Badge>} />
      <div className="mb-4">
        <Notice tone="info" title={`Not built yet — scheduled for milestone ${m.milestone}`}><T s={"This page is intentionally empty rather than showing invented data. It will be implemented milestone-by-milestone with tests, as set out in the roadmap."} /></Notice>
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        <section className="card card-pad">
          <h2 className="mb-2 text-sm font-semibold"><T s={"What will be built"} /></h2>
          <ul className="list-disc space-y-1.5 pl-5 text-sm text-fg/90">{m.planned.map((p) => <li key={p}>{p}</li>)}</ul>
        </section>
        <section className="card card-pad">
          <h2 className="mb-2 text-sm font-semibold"><T s={"Rules it must satisfy"} /></h2>
          <ul className="list-disc space-y-1.5 pl-5 text-sm text-fg/90">{m.guardrails.map((p) => <li key={p}>{p}</li>)}</ul>
        </section>
      </div>
    </>
  );
}
