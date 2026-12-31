import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { PageHeader } from "@/components/PageHeader";
import { useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";
import { formatDate } from "@/lib/locale-format";
import { Link, useSearchParams } from "react-router-dom";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Settings, Calendar, AlertTriangle, Users, ShieldCheck } from "lucide-react";

import { BudgetRolesPanel } from "@/components/BudgetRolesPanel";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { useMyAccess } from "@/hooks/use-my-access";
import { useFiscalCalendar } from "@/hooks/use-fiscal-calendar";
import { FISCAL_YEAR_STATUS_LABELS } from "@/lib/fiscal-calendar";
import { ANNUAL_SPREAD_LABELS, FORECAST_METHOD_LABELS, type AnnualSpread, type ForecastMethod } from "@/lib/budget-forecast";

// Libellés traduits à la lecture (langue courante).
const ACCOUNT_TYPES: [string, string][] = lazyValue<[string, string][]>(() => [["expense", tr("budget:shared.expenses")], ["revenue", tr("budget:shared.revenues")],
  ["asset", tr("budget:settings.type_asset")], ["liability", tr("budget:settings.type_liability")], ["equity", tr("budget:settings.type_equity")]]);
import { useBudgetControlSettings, useSaveBudgetControlSettings, DEFAULT_BUDGET_SETTINGS, type BudgetControlSettings } from "@/hooks/use-budget-control";

const tabs = lazyValue(() => [
  { id: "general", label: tr("budget:control.title"), icon: Settings },
  { id: "alerts", label: tr("budget:control.alerts_sheet"), icon: AlertTriangle },
  { id: "approval", label: tr("budget:settings.tab_approval"), icon: Users },
  { id: "periods", label: tr("budget:settings.tab_periods"), icon: Calendar },
  { id: "roles", label: tr("budget:settings.tab_roles"), icon: ShieldCheck },
]);

/*
 * Paramètres du budget (V78) : chaque onglet lit et écrit la base — plus de tableaux de démonstration.
 * Le budget ne passe aucune écriture comptable : l'onglet « GL Posting » a disparu. Les exercices sont ceux du
 * calendrier fiscal central (Paramètres → Calendrier fiscal). Écriture : droit budget.settings.
 */
export default function BudgetSettings() {
  useTranslation("budget");
  const [params, setParams] = useSearchParams();
  const activeTab = tabs.some((t) => t.id === params.get("tab")) ? params.get("tab")! : "general";
  const setActiveTab = (id: string) => setParams({ tab: id });

  return (
    <PageShell>
      <Breadcrumb items={[{ label: tr("budget:shared.finance") }, { label: tr("budget:shared.module"), href: "/budget" }, { label: tr("budget:shared.settings") }]} />
      <GuidanceBanner title={tr("budget:settings.title")} description={tr("budget:settings.guidance_desc")} />

      <PageHeader title={<span className="inline-flex flex-wrap items-center gap-2">{tr("budget:settings.title")}</span>} />

      <Tabs value={activeTab} onValueChange={(value) => setActiveTab(value as typeof activeTab)}>
        <TabsList aria-label={tr("budget:settings.title")} className="mb-3">
        {tabs.map(t => (
          <TabsTrigger key={t.id} value={t.id} className="gap-1.5">
            <t.icon className="w-3.5 h-3.5" />{t.label}
          </TabsTrigger>
        ))}
      </TabsList>
        <TabsContent value={activeTab}>

      {activeTab === "general" && <BudgetControlSettingsCard />}
      {activeTab === "alerts" && <BudgetAlertSettingsCard />}
      {activeTab === "approval" && <BudgetApprovalSettingsCard />}
      {activeTab === "periods" && <BudgetFiscalYearsCard />}
      {activeTab === "roles" && (
        <div className="max-w-6xl space-y-3">
          <p className="text-xs text-muted-foreground max-w-3xl"><Trans i18nKey="budget:settings.roles_intro" components={{ a: <Link className="text-primary underline" to="/settings?tab=roles" /> }} /></p>
          <BudgetRolesPanel />
        </div>
      )}
      </TabsContent>
      </Tabs>
    </PageShell>
  );
}

function useBudgetSettingsForm() {
  const { data: access } = useMyAccess();
  const canEdit = (access?.permissions ?? []).includes("budget.settings");
  const { data } = useBudgetControlSettings();
  const save = useSaveBudgetControlSettings();
  const [f, setF] = useState<BudgetControlSettings | null>(null);
  const v = f ?? data ?? DEFAULT_BUDGET_SETTINGS;
  return { canEdit, save, f, setF, v, set: (patch: Partial<BudgetControlSettings>) => setF({ ...v, ...patch }) };
}

const readOnlyNote = () => <p className="text-[11px] text-muted-foreground">{tr("budget:settings.read_only_code")}</p>;

function BudgetAlertSettingsCard() {
  useTranslation("budget");
  const { canEdit, save, f, setF, v, set } = useBudgetSettingsForm();
  const threshold = Number(v.alert_threshold_pct);
  const ok = threshold > 0 && threshold <= 100;
  return (
    <Card className="border-border max-w-2xl" data-testid="budget-alert-settings">
      <CardHeader className="p-4 pb-2"><CardTitle className="text-sm">{tr("budget:control.alerts_sheet")}</CardTitle></CardHeader>
      <CardContent className="p-4 pt-0 space-y-3 text-xs">
        <p className="text-muted-foreground"><Trans i18nKey="budget:settings.alerts_intro" components={{ b: <strong /> }} /></p>
        <div className="flex items-end gap-3">
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="bc-threshold">{tr("budget:settings.alert_threshold")}</Label>
            <Input id="bc-threshold" type="number" min={1} max={100} className="h-8 w-24 text-xs max-w-full" value={String(v.alert_threshold_pct)} disabled={!canEdit}
              onChange={(e) => set({ alert_threshold_pct: e.target.value === "" ? 0 : Number(e.target.value) })} /></div>
          {!ok && <p className="text-destructive">{tr("budget:settings.between_1_100")}</p>}
        </div>
        {canEdit ? <Button size="sm" className="h-8 text-xs" disabled={!f || !ok || save.isPending} onClick={() => save.mutate(v, { onSuccess: () => setF(null) })}>{tr("budget:shared.save")}</Button> : readOnlyNote()}
      </CardContent>
    </Card>
  );
}

function BudgetApprovalSettingsCard() {
  useTranslation("budget");
  const { canEdit, save, f, setF, v, set } = useBudgetSettingsForm();
  const t = Number(v.revision_threshold_pct);
  return (
    <Card className="border-border max-w-2xl" data-testid="budget-approval-settings">
      <CardHeader className="p-4 pb-2"><CardTitle className="text-sm">{tr("budget:settings.tab_approval")}</CardTitle></CardHeader>
      <CardContent className="p-4 pt-0 space-y-3 text-xs">
        <ul className="list-disc pl-4 space-y-1 text-muted-foreground">
          <li><Trans i18nKey="budget:settings.approval_rule_1" components={{ b: <strong /> }} /></li>
          <li>{tr("budget:settings.approval_rule_2")}</li>
          <li>{tr("budget:settings.approval_rule_3")}</li>
        </ul>
        <div className="flex items-start justify-between gap-3 border-t border-border/60 pt-2">
          <div><Label className="text-xs" htmlFor="bc-revision-2p">{tr("budget:settings.revision_2p")}</Label>
            <p className="text-[11px] text-muted-foreground">{tr("budget:settings.revision_2p_hint")}</p></div>
          <Switch id="bc-revision-2p" checked={v.revision_second_person} disabled={!canEdit} onCheckedChange={(c) => set({ revision_second_person: c })} />
        </div>
        <div className="flex items-start justify-between gap-3">
          <div><Label className="text-xs" htmlFor="bc-revision-threshold">{tr("budget:settings.revision_threshold")}</Label>
            <p className="text-[11px] text-muted-foreground">{tr("budget:settings.revision_threshold_hint")}</p></div>
          <Input id="bc-revision-threshold" type="number" min={0} className="h-8 w-24 text-xs max-w-full" value={String(v.revision_threshold_pct)} disabled={!canEdit || !v.revision_second_person}
            onChange={(e) => set({ revision_threshold_pct: e.target.value === "" ? 0 : Number(e.target.value) })} />
        </div>
        {canEdit ? <Button size="sm" className="h-8 text-xs" disabled={!f || !(t >= 0) || save.isPending} onClick={() => save.mutate(v, { onSuccess: () => setF(null) })}>{tr("budget:shared.save")}</Button> : readOnlyNote()}
      </CardContent>
    </Card>
  );
}

function BudgetFiscalYearsCard() {
  useTranslation("budget");
  const { data, isPending, error } = useFiscalCalendar();
  const years = data?.years ?? [];
  return (
    <Card className="border-border max-w-2xl" data-testid="budget-fiscal-years">
      <CardHeader className="p-4 pb-2"><CardTitle className="text-sm">{tr("budget:settings.tab_periods")}</CardTitle></CardHeader>
      <CardContent className="p-4 pt-0 space-y-2 text-xs">
        <p className="text-muted-foreground"><Trans i18nKey="budget:settings.fiscal_intro" components={{ a: <Link className="text-primary underline" to="/settings?tab=fiscal" /> }} /></p>
        {error && <p className="text-destructive" role="alert">{(error as Error).message}</p>}
        {isPending ? <p className="text-muted-foreground">{tr("budget:shared.loading")}</p> : years.length === 0
          ? <p className="text-muted-foreground">{tr("budget:settings.no_fiscal_year")}</p>
          : years.map((y) => (
            <div key={y.id} className="flex items-center justify-between p-3 border border-border rounded" data-testid="budget-fiscal-year">
              <div><div className="font-medium">{y.code}</div><div className="text-muted-foreground">{formatDate(y.start_date)} → {formatDate(y.end_date)}</div></div>
              <Badge variant={y.status === "open" ? "default" : "outline"} className="text-[10px]">{FISCAL_YEAR_STATUS_LABELS[y.status]}</Badge>
            </div>))}
      </CardContent>
    </Card>
  );
}

/* Contrôle budgétaire (V73, V77) : mode, niveau, pré-engagement des demandes d'achat, contrôle par section, seuil d'alerte. */
function BudgetControlSettingsCard() {
  useTranslation("budget");
  const { data: access } = useMyAccess();
  const canEdit = (access?.permissions ?? []).includes("budget.settings");
  const { data } = useBudgetControlSettings();
  const save = useSaveBudgetControlSettings();
  const [f, setF] = useState<BudgetControlSettings | null>(null);
  const v = f ?? data ?? DEFAULT_BUDGET_SETTINGS;
  const set = (patch: Partial<BudgetControlSettings>) => setF({ ...v, ...patch });
  const toggle = (id: string, label: string, hint: string, key: "precommit_requisitions" | "control_requisitions" | "analytic_control" | "control_expense_reports", disabled = false) => (
    <div className="flex items-start justify-between gap-3 border-t border-border/60 pt-2">
      <div><Label className="text-xs" htmlFor={id}>{label}</Label><p className="text-[11px] text-muted-foreground">{hint}</p></div>
      <Switch id={id} checked={v[key]} disabled={!canEdit || disabled} onCheckedChange={(c) => set({ [key]: c } as Partial<BudgetControlSettings>)} />
    </div>
  );
  return (
    <Card className="border-border max-w-2xl" data-testid="budget-control-settings">
      <CardHeader className="p-4 pb-2"><CardTitle className="text-sm">{tr("budget:control.title")}</CardTitle></CardHeader>
      <CardContent className="p-4 pt-0 space-y-3 text-xs">
        <p className="text-muted-foreground">{tr("budget:settings.control_intro")}</p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="bc-mode">{tr("budget:settings.mode")}</Label>
            <select id="bc-mode" className="w-full h-8 rounded-md border border-input bg-background px-2 text-xs" value={v.control_mode} disabled={!canEdit} onChange={(e) => set({ control_mode: e.target.value as BudgetControlSettings["control_mode"] })}>
              <option value="off">{tr("budget:settings.mode_off")}</option><option value="warn">{tr("budget:settings.mode_warn")}</option><option value="block">{tr("budget:settings.mode_block")}</option>
            </select></div>
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="bc-level">{tr("budget:settings.level")}</Label>
            <select id="bc-level" className="w-full h-8 rounded-md border border-input bg-background px-2 text-xs" value={v.control_level} disabled={!canEdit} onChange={(e) => set({ control_level: e.target.value as BudgetControlSettings["control_level"] })}>
              <option value="year">{tr("budget:settings.level_year")}</option><option value="month">{tr("budget:settings.level_month")}</option>
            </select></div>
        </div>
        <div className="space-y-1.5 border-t border-border/60 pt-2"><Label className="text-xs" htmlFor="bc-no-budget">{tr("budget:settings.no_budget")}</Label>
          <select id="bc-no-budget" className="w-full sm:w-1/2 h-8 rounded-md border border-input bg-background px-2 text-xs" value={v.no_budget_action} disabled={!canEdit || v.control_mode === "off"}
            onChange={(e) => set({ no_budget_action: e.target.value as BudgetControlSettings["no_budget_action"] })}>
            <option value="ignore">{tr("budget:settings.no_budget_ignore")}</option><option value="warn">{tr("budget:settings.mode_warn")}</option><option value="block">{tr("budget:settings.mode_block")}</option>
          </select>
          <p className="text-[11px] text-muted-foreground">{tr("budget:settings.no_budget_hint")}</p></div>
        {toggle("bc-precommit", tr("budget:settings.precommit"), tr("budget:settings.precommit_hint"), "precommit_requisitions")}
        {toggle("bc-control-pr", tr("budget:settings.control_pr"), tr("budget:settings.control_pr_hint"), "control_requisitions", !v.precommit_requisitions)}
        {toggle("bc-analytic", tr("budget:settings.analytic"), tr("budget:settings.analytic_hint"), "analytic_control")}
        <div className="flex items-start gap-2 border-t border-border/60 pt-2">
          <input id="budget-control-expense-reports" type="checkbox" className="mt-0.5" checked={v.control_expense_reports} disabled={!canEdit}
            onChange={(e) => set({ control_expense_reports: e.target.checked })} />
          <div><Label className="text-xs" htmlFor="budget-control-expense-reports">{tr("budget:settings.control_expenses")}</Label>
            <p className="text-[11px] text-muted-foreground">{tr("budget:settings.control_expenses_hint")}</p></div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 border-t border-border/60 pt-2">
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="bc-method">{tr("budget:settings.method")}</Label>
            <select id="bc-method" className="w-full h-8 rounded-md border border-input bg-background px-2 text-xs" value={v.forecast_method} disabled={!canEdit}
              onChange={(e) => set({ forecast_method: e.target.value as ForecastMethod })}>
              {(Object.keys(FORECAST_METHOD_LABELS) as ForecastMethod[]).map((k) => <option key={k} value={k}>{FORECAST_METHOD_LABELS[k]}</option>)}
            </select></div>
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="bc-spread">{tr("budget:settings.spread")}</Label>
            <select id="bc-spread" className="w-full h-8 rounded-md border border-input bg-background px-2 text-xs" value={v.annual_spread} disabled={!canEdit}
              onChange={(e) => set({ annual_spread: e.target.value as AnnualSpread })}>
              {(Object.keys(ANNUAL_SPREAD_LABELS) as AnnualSpread[]).map((k) => <option key={k} value={k}>{ANNUAL_SPREAD_LABELS[k]}</option>)}
            </select></div>
        </div>
        <fieldset className="border-t border-border/60 pt-2 space-y-1.5">
          <legend className="text-xs font-medium">{tr("budget:settings.budgetable_types")}</legend>
          <p className="text-[11px] text-muted-foreground">{tr("budget:settings.budgetable_hint")}</p>
          <div className="flex flex-wrap gap-3">
            {ACCOUNT_TYPES.map(([t, l]) => (
              <label key={t} className="inline-flex items-center gap-1.5 text-xs min-h-11">
                <input type="checkbox" checked={v.budgetable_types.includes(t)} disabled={!canEdit}
                  onChange={(e) => set({ budgetable_types: e.target.checked ? [...v.budgetable_types, t] : v.budgetable_types.filter((x) => x !== t) })} />{l}
              </label>))}
          </div>
          {v.budgetable_types.length === 0 && <p className="text-[11px] text-destructive">{tr("budget:settings.one_type")}</p>}
        </fieldset>
        {canEdit ? <Button size="sm" className="h-8 text-xs" disabled={!f || v.budgetable_types.length === 0 || save.isPending} onClick={() => save.mutate(v, { onSuccess: () => setF(null) })}>{tr("budget:shared.save")}</Button>
          : <p className="text-[11px] text-muted-foreground">{tr("budget:settings.read_only")}</p>}
      </CardContent>
    </Card>
  );
}
