import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Table } from "@/components/ui/table";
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
  useTranslation("gl");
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
      <div className="card-elevated overflow-x-auto">
        <Table aria-label={tr("gl:frameworks.chart_frameworks")} className="w-full text-xs" data-testid="frameworks-table">
          <thead><tr className="bg-muted/30 text-muted-foreground">
            <th className="text-left p-2">{tr("gl:frameworks.referentiel_2")}</th><th className="text-left">{tr("gl:frameworks.nature")}</th><th className="text-left">{tr("gl:frameworks.pays_zone")}</th>
            <th className="text-left">{tr("gl:frameworks.versions")}</th><th className="text-right">{tr("gl:frameworks.comptes_de_reference")}</th><th className="text-left pl-3">{tr("gl:frameworks.validation")}</th>
          </tr></thead>
          <tbody>
            {(data?.frameworks ?? []).map((f) => (
              <tr key={f.code} data-testid="framework-row" className={cn("border-t border-border/50 align-top", f.code === current && "bg-primary/5")}>
                <td className="p-2"><p className="font-medium">{f.short_label ?? f.code} {f.code === current && <span className="text-primary">{tr("gl:frameworks.applique")}</span>}</p>
                  <p className="text-muted-foreground">{f.name}</p></td>
                <td>{KIND[f.kind] ?? f.kind}</td>
                <td>{f.country ?? "—"}</td>
                <td>{(data?.versions ?? []).filter((v) => v.framework_code === f.code).map((v) => (
                  <div key={v.version} className="flex items-center gap-1.5 py-0.5">
                    <span className="font-mono">{v.version}</span><span className="text-muted-foreground">{tr("gl:frameworks.des_le")} {formatDate(v.effective_from)}</span>
                    <StatusBadge status={VERSION_STATUS[v.status]?.[0] ?? "neutral"} label={VERSION_STATUS[v.status]?.[1] ?? v.status} />
                  </div>))}</td>
                <td className="text-right tabular-nums">{data?.referenceCounts[f.code] ?? 0}</td>
                <td className="pl-3">{f.is_validated ? <StatusBadge status="success" label={tr("gl:frameworks.valide")} /> : <StatusBadge status="warning" label={tr("gl:frameworks.a_valider_par_l_expert_comptable")} />}</td>
              </tr>
            ))}
          </tbody>
        </Table>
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
  return (
    <div className="space-y-2">
      {!canEdit && <p className="text-[11px] text-muted-foreground">{tr("gl:frameworks.lecture_seule_le_droit_administrer_les_plans")}</p>}
      <div className="card-elevated overflow-x-auto">
        <Table aria-label={tr("gl:frameworks.chart_frameworks")} className="w-full text-xs" data-testid="quality-rules">
          <thead><tr className="bg-muted/30 text-muted-foreground">
            <th className="text-left p-2">{tr("gl:frameworks.regle")}</th><th className="text-left">{tr("gl:frameworks.gravite_du_referentiel")}</th><th className="text-left">{tr("gl:frameworks.actif")}</th>
            <th className="text-left">{tr("gl:frameworks.gravite_pour_la_societe")}</th><th />
          </tr></thead>
          <tbody>
            {(data?.rules ?? []).map((r) => {
              const o = data?.overrides.find((x) => x.rule_code === r.rule_code);
              const eff = effectiveRule(r, o);
              return (
                <tr key={r.rule_code} data-testid="quality-rule-row" className="border-t border-border/50">
                  <td className="p-2"><p className="font-medium">{r.label}</p><p className="text-muted-foreground font-mono text-[10px]">{r.rule_code}
                    {typeof r.params?.pattern === "string" ? ` · motif ${r.params.pattern}` : ""}</p></td>
                  <td>{SEVERITIES.find(([v]) => v === r.severity)?.[1]}</td>
                  <td><Switch aria-label={tr("gl:frameworks.activer_la_regle_label", { label: r.label })} checked={eff.enabled} disabled={!canEdit || set.isPending}
                    onCheckedChange={(v) => set.mutate({ rule_code: r.rule_code, enabled: v, severity: o?.severity ?? null })} /></td>
                  <td><select aria-label={tr("gl:frameworks.gravite_de_la_regle_label", { label: r.label })} className="h-7 rounded-md border border-input bg-background px-2 text-xs"
                    value={eff.severity} disabled={!canEdit || !eff.enabled || set.isPending}
                    onChange={(e) => set.mutate({ rule_code: r.rule_code, enabled: eff.enabled, severity: e.target.value as Severity })}>
                    {SEVERITIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select></td>
                  <td className="pr-2 text-right">{canEdit && o && <Button size="sm" variant="ghost" className="h-6 text-[10px]"
                    onClick={() => set.mutate({ rule_code: r.rule_code, reset: true })}>{tr("gl:frameworks.retablir")}</Button>}</td>
                </tr>
              );
            })}
          </tbody>
        </Table>
      </div>
      <p className="text-[11px] text-muted-foreground">{tr("gl:frameworks.une_regle_desactivee_n_est_plus_controlee")}</p>
    </div>
  );
}
