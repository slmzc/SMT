import type { Metadata } from "next";
import Link from "next/link";
import {
  QUALIFICATION_VERSION,
  INTERNAL_SOURCE_DEFS,
  LARGE_HOLDER_SOURCE_DEF,
  RECURRENCE_SOURCE_DEF,
  TOKEN_SOURCE_DEFS,
  sourceKindFromId,
  type DiscoverySourceKind,
} from "@smia/shared";
import { getDiscoveryRepository, getRepository, getTokenQualificationSettingsRepository } from "@/lib/repository";
import { getRuntimeConfig } from "@/lib/runtime-settings";
import { TOKEN_QUALIFICATION_VERSION, type TokenQualificationSettingsPatch } from "@smia/shared";
import { TokenQualificationForm } from "@/components/token-qualification-form";
import { providerHealthReport, todayUtc } from "@/lib/provider-registry";
import { ProviderHealthPanel } from "@/components/provider-health-panel";
import { EDITABLE_FIELDS, UNAVAILABLE_NOTE, fieldLimits, isSourceConfigurable, type EditableField } from "@/lib/source-settings";
import { RadarNav } from "@/components/radar-nav";
import { Badge, Notice, PageHeader } from "@/components/ui";
import { SourceConfigForm, type SourceConfigFormProps } from "@/components/source-config-form";
import { QualificationForm } from "@/components/qualification-form";
import { TokenTargetsPanel } from "@/components/token-targets-panel";
import { withTokenNames } from "@/lib/token-names";
import { SeedListForm } from "@/components/seed-list-form";
import { T } from "@/components/t";

export const metadata: Metadata = { title: "Radar settings" };
export const dynamic = "force-dynamic";

const DEFS = [...INTERNAL_SOURCE_DEFS, ...TOKEN_SOURCE_DEFS, LARGE_HOLDER_SOURCE_DEF, RECURRENCE_SOURCE_DEF];

export default async function RadarSettingsPage() {
  const cfg = await getRuntimeConfig();
  const live = cfg.mode === "live";
  let load: { forms: SourceConfigFormProps[]; qualification: Record<string, number>; tokenSettings: TokenQualificationSettingsPatch; targets: Awaited<ReturnType<Awaited<ReturnType<typeof getDiscoveryRepository>>["listTargets"]>> } | { error: string };
  try {
    const discovery = await getDiscoveryRepository();
    const [rows, targets, settings, tokenSettings] = await Promise.all([discovery.listSources(), discovery.listTargets({ chain: "solana" }), discovery.getSettings(), getTokenQualificationSettingsRepository().then((r) => r.get())]);
    const byId = new Map(rows.map((r) => [r.id, r]));
    const forms: SourceConfigFormProps[] = DEFS.map((d) => {
      const row = byId.get(d.id);
      const kind = sourceKindFromId(d.id) as DiscoverySourceKind;
      const cfgNum = (k: EditableField) => (typeof row?.config[k] === "number" ? (row.config[k] as number) : undefined);
      return {
        id: d.id,
        label: d.label,
        description: d.description,
        enabled: row?.enabled ?? true,
        values: Object.fromEntries(EDITABLE_FIELDS.flatMap((f) => (cfgNum(f) === undefined ? [] : [[f, cfgNum(f)]]))) as SourceConfigFormProps["values"],
        limits: fieldLimits(kind),
        unavailableNote: isSourceConfigurable(kind) ? null : UNAVAILABLE_NOTE,
        registered: Boolean(row),
      };
    });
    load = { forms, targets, qualification: settings.qualification, tokenSettings };
  } catch (e) {
    console.error("radar settings failed", e instanceof Error ? e.message : "unknown");
    load = { error: "Settings could not be loaded. Check the server configuration and try again." };
  }

  let usedToday: number | null = null;
  try {
    usedToday = await (await getRepository()).getProviderUsage("helius", todayUtc());
  } catch {
    usedToday = null; // shown as "unavailable"; never blocks the page
  }
  const health = providerHealthReport(cfg, usedToday);

  return (
    <>
      <RadarNav active="settings" />
      <PageHeader
        title={<T s={"Radar settings"} />}
        subtitle={<T s={"Enable or disable each discovery source and set its cadence and limits. Values stay inside hard maxima; every change is recorded in the audit log (see History)."} />}
        actions={<><Link href="/radar" className="btn"><T s={"← Radar"} /></Link><Link href="/radar/history" className="btn"><T s={"History →"} /></Link>{!live ? <Badge tone="bad" title="Demo data, not chain data"><T s={"Synthetic demo"} /></Badge> : null}</>}
      />
      <div className="mb-4">
        <Notice tone="info" title={<T s={"Limits protect your provider budget"} />}>
          Sources that call a provider are also bounded by the daily API cap ({cfg.dailyApiCap}/day) and the automation share. A blank number restores the default. Fields this form does not edit keep their stored values.
        </Notice>
      </div>
      {"error" in load ? (
        <Notice tone="bad" title={<T s={"Could not load settings"} />}>{load.error}</Notice>
      ) : (
        <div className="space-y-4">
          <ProviderHealthPanel report={health} />
          <section aria-labelledby="src-h" className="space-y-3">
            <h2 id="src-h" className="text-sm font-semibold"><T s={"Sources"} /></h2>
            {load.forms.map((f) => <SourceConfigForm key={f.id} {...f} />)}
          </section>
          <section aria-labelledby="qual-h" className="space-y-3">
            <h2 id="qual-h" className="text-sm font-semibold"><T s={"Qualification rules"} /></h2>
            <QualificationForm values={load.qualification} version={QUALIFICATION_VERSION} />
          </section>
          <section aria-labelledby="tokqual-h" className="space-y-3">
            <h2 id="tokqual-h" className="text-sm font-semibold"><T s={"Token qualification rules"} /></h2>
            <TokenQualificationForm values={load.tokenSettings} version={TOKEN_QUALIFICATION_VERSION} />
          </section>
          <TokenTargetsPanel targets={await withTokenNames(load.targets)} liveMode={live} hasProvider={Boolean(cfg.heliusKey)} />
          <SeedListForm liveImport={live} />
        </div>
      )}
    </>
  );
}
