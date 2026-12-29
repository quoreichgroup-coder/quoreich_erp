import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { LedgerList, RIGHT, text } from "@/components/ledger-grid";
import { PageHeader } from "@/components/PageHeader";
import { useSearchParams } from "react-router-dom";
import { Loader2 } from "lucide-react";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { StatusBadge } from "@/components/StatusBadge";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { ChartImport } from "@/components/ChartImport";
import { ChartMappings } from "@/components/ChartMappings";
import { ChartMigration } from "@/components/ChartMigration";
import { useMyAccess } from "@/hooks/use-my-access";
import { tr } from "@/i18n";
import { formatDate } from "@/lib/locale-format";
import { useTranslation } from "react-i18next";
import { lazyValue } from "@/i18n/lazy-value";
import {
  effectiveFramework, effectiveRule, useFrameworks, useOperationalChart, useQualityRules, useSetQualityRule, type Severity,
} from "@/hooks/use-chart-frameworks";

/*
 * Plans et référentiels (lots PC-3 à PC-6, docs/audit-erp/12). PC-3 : référentiels comptables versionnés
 * (données de plateforme, lecture seule) et règles de qualité du plan, activables et de gravité
 * réglable par société (droit accounting.chart_admin). PC-4 : import guidé (onglet Import). PC-5 :
 * correspondances et plans secondaires (onglet Correspondances). PC-6 : migration du plan
 * opérationnel (onglet Migration).
 */
const TABS: [string, string][] = lazyValue(() => ([["frameworks", tr("gl:frameworks.referentiels")], ["rules", tr("gl:frameworks.regles_de_qualite")], ["import", tr("gl:frameworks.import")], ["mappings", tr("gl:frameworks.correspondances")], ["migration", tr("gl:frameworks.migration")]]));
const KIND: Record<string, string> = lazyValue(() => ({ legal: tr("gl:frameworks.legal"), erp: "ERP", group: tr("gl:frameworks.groupe"), custom: tr("gl:frameworks.personnalise") }));
const VERSION_STATUS: Record<string, [string, string]> = lazyValue(() => ({ published: ["success", tr("gl:frameworks.publiee")], draft: ["neutral", tr("gl:frameworks.brouillon")], archived: ["neutral", tr("gl:frameworks.archivee")] }));
const SEVERITIES: [Severity, string][] = lazyValue(() => ([["error", tr("gl:frameworks.erreur")], ["warning", tr("gl:frameworks.a_revoir")], ["info", tr("gl:frameworks.information")]]));

export default function ChartFrameworks() {
  // Charge le catalogue du grand livre (suspend jusqu'au chargement) et rerend la page au changement de langue.
  useTranslation(["gl", "maintenance"]);
  const [params, setParams] = useSearchParams();
  const tab = TABS.some(([v]) => v === params.get("tab")) ? params.get("tab")! : "frameworks";
  return (
    <PageShell>
      <Breadcrumb items={[{ label: tr("gl:frameworks.comptabilite"), href: "/journal" }, { label: tr("gl:frameworks.grand_livre"), href: "/journal" }, { label: tr("gl:frameworks.plans_et_referentiels") }]} />
      <GuidanceBanner message={tr("gl:frameworks.referentiels_comptables_applicables_syscohada_pc")} />
      <PageHeader title={tr("gl:frameworks.plans_et_referentiels")} description={<p className="text-xs text-muted-foreground">{tr("gl:frameworks.referentiel_du_plan_operationnel_versions_regles")}</p>} />
      <Tabs value={tab} onValueChange={(value) => setParams({ tab: value })} className="min-w-0 space-y-4">
      <TabsList aria-label={tr("gl:frameworks.vues_du_module")} className="flex gap-1 border-b border-border max-w-full overflow-x-auto" role="tablist">
        {TABS.map(([v, l]) => (
          <TabsTrigger value={v} key={v}
            className={cn("px-3 py-2 text-xs border-b-2 -mb-px", tab === v ? "border-primary text-primary font-medium" : "border-transparent text-muted-foreground hover:text-foreground")}>{l}</TabsTrigger>
        ))}
      </TabsList>
      <TabsContent value={tab}>{tab === "frameworks" ? <FrameworksTab /> : tab === "rules" ? <RulesTab /> : tab === "import" ? <ChartImport /> : tab === "mappings" ? <ChartMappings /> : <ChartMigration />}</TabsContent>

      </Tabs>
    </PageShell>
  );
}

function FrameworksTab() {
  const { data, isLoading, error } = useFrameworks();
  const { data: chart } = useOperationalChart();
  const current = effectiveFramework(chart);
  if (isLoading) return <div className="flex justify-center py-10"><Loader2 className="w-5 h-5 animate-spin text-muted-foreground" /></div>;
  if (error) return <p className="text-xs text-destructive" role="alert">{(error as Error).message}</p>;
  return (
    <div className="space-y-3">
      <div className="card-elevated p-4 text-xs" data-testid="operational-chart">
        <p className="font-semibold text-sm">{chart?.name ?? tr("gl:frameworks.plan_principal")}</p>
        <p className="text-muted-foreground">{tr("gl:frameworks.referentiel")} {data?.frameworks.find((f) => f.code === current)?.name ?? current}
          {chart?.framework_version ? ` · version ${chart.framework_version}` : ""}{chart?.framework_code ? "" : tr("gl:frameworks.par_defaut_aucun_referentiel_applique")}</p>
        <p className="text-muted-foreground">{tr("gl:frameworks.changer_de_referentiel_est_une_migration_comptab")}</p>
      </div>
      <div className="card-elevated min-w-0">
        <LedgerList<NonNullable<typeof data>["frameworks"][number]> id="gl-frameworks" rows={data?.frameworks ?? []} rowKey={(f) => f.code} testId="frameworks-table" rowTestId="framework-row" rowClass={(f) => (f.code === current ? "bg-primary/5" : undefined)}
          label={tr("gl:frameworks.plans_et_referentiels")} empty="—"
          columns={[
            { key: "name", label: tr("gl:frameworks.referentiel_2"), kind: "primary", text: (f) => `${f.short_label ?? f.code} ${f.name}`, cell: (f) => <><p className="font-medium">{f.short_label ?? f.code} {f.code === current && <span className="text-primary">{tr("gl:frameworks.applique")}</span>}</p>
              <p className="text-muted-foreground">{f.name}</p></> },
            text("kind", tr("gl:frameworks.nature"), (f) => KIND[f.kind] ?? f.kind, { filter: "values" }), text("country", tr("gl:frameworks.pays_zone"), (f) => f.country),
            { key: "versions", label: tr("gl:frameworks.versions"), wide: true, cell: (f) => (data?.versions ?? []).filter((v) => v.framework_code === f.code).map((v) => (
              <div key={v.version} className="flex flex-wrap items-center gap-1.5 py-0.5">
                <span className="font-mono">{v.version}</span><span className="text-muted-foreground">{tr("gl:frameworks.des_le")} {formatDate(v.effective_from)}</span>
                <StatusBadge status={VERSION_STATUS[v.status]?.[0] ?? "neutral"} label={VERSION_STATUS[v.status]?.[1] ?? v.status} />
              </div>)) },
            { key: "accounts", label: tr("gl:frameworks.comptes_de_reference"), ...RIGHT, text: (f) => String(data?.referenceCounts[f.code] ?? 0), sort: (f) => data?.referenceCounts[f.code] ?? 0 },
            { key: "valid", label: tr("gl:frameworks.validation"), filter: "values", text: (f) => f.is_validated ? tr("gl:frameworks.valide") : tr("gl:frameworks.a_valider_par_l_expert_comptable"), cell: (f) => f.is_validated ? <StatusBadge status="success" label={tr("gl:frameworks.valide")} /> : <StatusBadge status="warning" label={tr("gl:frameworks.a_valider_par_l_expert_comptable")} /> },
          ]} />
      </div>
    </div>
  );
}

function RulesTab() {
  const { data: chart } = useOperationalChart();
  const framework = effectiveFramework(chart);
  const { data, isLoading, error } = useQualityRules(framework);
  const { data: access } = useMyAccess();
  const canEdit = (access?.permissions ?? []).includes("accounting.chart_admin");
  const set = useSetQualityRule();
  if (isLoading) return <div className="flex justify-center py-10"><Loader2 className="w-5 h-5 animate-spin text-muted-foreground" /></div>;
  if (error) return <p className="text-xs text-destructive" role="alert">{(error as Error).message}</p>;
  const rules = data?.rules ?? [];
  const ruleOf = (r: (typeof rules)[number]) => { const o = data?.overrides.find((x) => x.rule_code === r.rule_code); return { o, eff: effectiveRule(r, o) }; };
  return (
    <div className="space-y-2">
      {!canEdit && <p className="text-[11px] text-muted-foreground">{tr("gl:frameworks.lecture_seule_le_droit_administrer_les_plans")}</p>}
      <div className="card-elevated min-w-0">
        <LedgerList<(typeof rules)[number]> id="gl-quality-rules" rows={rules} rowKey={(r) => r.rule_code} testId="quality-rules" rowTestId="quality-rule-row"
          label={tr("gl:frameworks.regle")} empty="—"
          columns={[
            { key: "rule", label: tr("gl:frameworks.regle"), kind: "primary", text: (r) => r.label, cell: (r) => <><p className="font-medium">{r.label}</p><p className="font-mono text-[10px] text-muted-foreground">{r.rule_code}
              {typeof r.params?.pattern === "string" ? ` · motif ${r.params.pattern}` : ""}</p></> },
            text("severity", tr("gl:frameworks.gravite_du_referentiel"), (r) => SEVERITIES.find(([v]) => v === r.severity)?.[1], { filter: "values" }),
            { key: "active", label: tr("gl:frameworks.actif"), cell: (r) => <Switch aria-label={tr("gl:frameworks.activer_la_regle_label", { label: r.label })} checked={ruleOf(r).eff.enabled} disabled={!canEdit || set.isPending}
              onCheckedChange={(v) => set.mutate({ rule_code: r.rule_code, enabled: v, severity: ruleOf(r).o?.severity ?? null })} /> },
            { key: "own", label: tr("gl:frameworks.gravite_pour_la_societe"), cell: (r) => <select aria-label={tr("gl:frameworks.gravite_de_la_regle_label", { label: r.label })} className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs md:w-auto"
              value={ruleOf(r).eff.severity} disabled={!canEdit || !ruleOf(r).eff.enabled || set.isPending}
              onChange={(e) => set.mutate({ rule_code: r.rule_code, enabled: ruleOf(r).eff.enabled, severity: e.target.value as Severity })}>
              {SEVERITIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select> },
            { key: "reset", label: "", kind: "actions", pin: "end", cell: (r) => canEdit && ruleOf(r).o && <Button size="sm" variant="ghost" className="text-xs md:h-7"
              onClick={() => set.mutate({ rule_code: r.rule_code, reset: true })}>{tr("gl:frameworks.retablir")}</Button> },
          ]} />
      </div>
      <p className="text-[11px] text-muted-foreground">{tr("gl:frameworks.une_regle_desactivee_n_est_plus_controlee")}</p>
    </div>
  );
}
