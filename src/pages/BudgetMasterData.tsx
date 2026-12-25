import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { appConfirm } from "@/lib/app-dialogs";
import { Table } from "@/components/ui/table";
import { PageHeader } from "@/components/PageHeader";
import { useMemo, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";
import { formatNumber } from "@/lib/locale-format";
import { Link, useSearchParams } from "react-router-dom";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { StatusBadge } from "@/components/StatusBadge";
import { ExportButtons } from "@/components/ExportButtons";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useMyAccess } from "@/hooks/use-my-access";
import { useAnalyticsSetup } from "@/hooks/use-analytics-setup";
import {
  useBudgetableAccounts, useBudgetControlSettings, useBudgetList, useBudgetScenarios, useBudgetStatus, useDeleteBudgetScenario, useSaveBudgetScenario,
  DEFAULT_BUDGET_SETTINGS, type BudgetScenario,
} from "@/hooks/use-budget-control";
import { cn } from "@/lib/utils";

/*
 * Budget → Données de base (V79) : budgets de la société (tous exercices), scénarios (paramétrables,
 * désactivables), comptes budgétables (selon les types des paramètres) et sections analytiques. Tout vient de la
 * base ; aucune donnée de démonstration.
 */
const fmt = (n: number) => formatNumber(Number(n || 0), { maximumFractionDigits: 0 });
// Libellés traduits à la lecture (langue courante).
const STATUS: Record<string, [string, string]> = lazyValue<Record<string, [string, string]>>(() => ({
  draft: ["neutral", tr("budget:status.draft")], submitted: ["warning", tr("budget:status.submitted")],
  approved: ["success", tr("budget:status.approved")], closed: ["neutral", tr("budget:status.closed")] }));
const TYPE_LABEL: Record<string, string> = lazyValue<Record<string, string>>(() => ({ expense: tr("budget:shared.expenses"), revenue: tr("budget:shared.revenues"),
  asset: tr("budget:master.type_asset"), liability: tr("budget:settings.type_liability"), equity: tr("budget:settings.type_equity") }));
const TAB_IDS = ["budgets", "scenarios", "accounts", "sections"] as const;
const TABS: readonly (readonly [(typeof TAB_IDS)[number], string])[] = lazyValue<[(typeof TAB_IDS)[number], string][]>(() => [
  ["budgets", tr("budget:tx.tab_budgets")], ["scenarios", tr("budget:master.tab_scenarios")], ["accounts", tr("budget:master.tab_accounts")], ["sections", tr("budget:master.tab_sections")]]);
const thisYear = String(new Date().getFullYear());

export default function BudgetMasterData() {
  useTranslation("budget");
  const [params, setParams] = useSearchParams();
  const tab = TAB_IDS.find((t) => t === params.get("tab")) ?? "budgets";
  const permissions = useMyAccess().data?.permissions ?? [];
  const can = { export: permissions.includes("budget.export"), settings: permissions.includes("budget.settings") };
  return (
    <PageShell>
      <Breadcrumb items={[{ label: tr("budget:shared.finance") }, { label: tr("budget:shared.module"), href: "/budget" }, { label: tr("budget:master.breadcrumb") }]} />
      <GuidanceBanner title={tr("budget:master.title")} description={tr("budget:master.guidance_desc")} />
      <PageHeader title={<span className="inline-flex flex-wrap items-center gap-2">{tr("budget:master.title")}</span>} />
      <Tabs value={tab} onValueChange={(value) => setParams({ tab: value as typeof tab })}>
        <TabsList aria-label={tr("budget:master.title")} className="mb-3">
        {TABS.map(([v, l]) => (
          <TabsTrigger key={v} value={v} className="gap-1.5">{l}</TabsTrigger>))}
      </TabsList>
        <TabsContent value={tab}>
      {tab === "budgets" && <BudgetsTab canExport={can.export} />}
      {tab === "scenarios" && <ScenariosTab canEdit={can.settings} />}
      {tab === "accounts" && <AccountsTab canExport={can.export} />}
      {tab === "sections" && <SectionsTab />}
      </TabsContent>
      </Tabs>
    </PageShell>
  );
}

function BudgetsTab({ canExport }: { canExport: boolean }) {
  useTranslation("budget");
  const { data: budgets = [], isPending } = useBudgetList();
  const { data: scenarios = [] } = useBudgetScenarios();
  const name = new Map(scenarios.map((s) => [s.code, s.name]));
  const [year, setYear] = useState("");
  const shown = budgets.filter((b) => !year || b.fiscal_year === year);
  const years = [...new Set(budgets.map((b) => b.fiscal_year))].sort().reverse();
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-2">
        <div className="space-y-1"><Label className="text-xs" htmlFor="md-year">{tr("budget:shared.fiscal_year")}</Label>
          <select id="md-year" className="h-8 rounded-md border border-input bg-background px-2 text-xs" value={year} onChange={(e) => setYear(e.target.value)}>
            <option value="">{tr("budget:master.all")}</option>{years.map((y) => <option key={y} value={y}>{y}</option>)}
          </select></div>
        {canExport && <ExportButtons label={tr("budget:master.export_budgets")} filename="budgets" sheetName={tr("budget:tx.budgets_aria")}
          rows={shown.map((b) => ({ budget: b.name, exercice: b.fiscal_year, scenario: name.get(b.scenario) ?? b.scenario, etat: STATUS[b.status][1], controle: b.is_control ? tr("budget:master.yes_lower") : tr("budget:master.no_lower"), total: b.total_amount }))}
          columns={[{ key: "budget", header: tr("budget:shared.budget"), width: 30 }, { key: "exercice", header: tr("budget:shared.fiscal_year"), width: 10 }, { key: "scenario", header: tr("budget:shared.scenario"), width: 22 },
            { key: "etat", header: tr("budget:shared.state"), width: 12 }, { key: "controle", header: tr("budget:tx.control_budget"), width: 18 }, { key: "total", header: tr("budget:shared.total"), width: 16 }]} />}
      </div>
      <div className="card-elevated overflow-x-auto">
        <Table aria-label={tr("budget:master.budgets_aria")} className="w-full text-xs min-w-[40rem]" data-testid="md-budgets">
          <thead><tr className="bg-muted/30 text-muted-foreground"><th className="text-left p-2">{tr("budget:shared.budget")}</th><th className="text-left">{tr("budget:shared.fiscal_year")}</th><th className="text-left">{tr("budget:shared.scenario")}</th>
            <th className="text-right">{tr("budget:shared.total")}</th><th className="text-left pl-3">{tr("budget:shared.state")}</th><th /></tr></thead>
          <tbody>
            {isPending ? <tr><td colSpan={6} className="p-4 text-center text-muted-foreground">{tr("budget:shared.loading")}</td></tr>
              : shown.length === 0 ? <tr><td colSpan={6} className="p-4 text-center text-muted-foreground">{tr("budget:master.no_budget")}</td></tr>
              : shown.map((b) => (
                <tr key={b.id} data-testid="md-budget-row" className="border-t border-border/50">
                  <td className="p-2 font-medium">{b.name}</td><td>{b.fiscal_year}</td><td>{name.get(b.scenario) ?? b.scenario}</td>
                  <td className="text-right tabular-nums">{fmt(b.total_amount)}</td>
                  <td className="pl-3 space-x-1"><StatusBadge status={STATUS[b.status][0]} label={STATUS[b.status][1]} />{b.is_control && <StatusBadge status="info" label={tr("budget:tx.control_badge")} />}</td>
                  <td className="pr-2 text-right"><Link className="text-primary underline" to={`/budget/transactions?budget=${b.id}`}>{tr("budget:master.open")}</Link></td>
                </tr>))}
          </tbody>
        </Table>
      </div>
    </div>
  );
}

function ScenariosTab({ canEdit }: { canEdit: boolean }) {
  useTranslation("budget");
  const { data: scenarios = [], isPending } = useBudgetScenarios();
  const save = useSaveBudgetScenario(), remove = useDeleteBudgetScenario();
  const [edit, setEdit] = useState<BudgetScenario | "new" | null>(null);
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <p className="text-xs text-muted-foreground max-w-3xl">{tr("budget:master.scenarios_intro")}</p>
        {canEdit && <Button size="sm" className="h-8 text-xs" onClick={() => setEdit("new")}>{tr("budget:master.new_scenario")}</Button>}
      </div>
      <div className="card-elevated overflow-x-auto">
        <Table aria-label={tr("budget:master.scenarios_aria")} className="w-full text-xs min-w-[40rem]" data-testid="md-scenarios">
          <thead><tr className="bg-muted/30 text-muted-foreground"><th className="text-left p-2">{tr("budget:master.code")}</th><th className="text-left">{tr("budget:master.label")}</th><th className="text-left">{tr("budget:master.description")}</th>
            <th className="text-right">{tr("budget:master.order")}</th><th className="text-left pl-3">{tr("budget:shared.state")}</th><th /></tr></thead>
          <tbody>
            {isPending ? <tr><td colSpan={6} className="p-4 text-center text-muted-foreground">{tr("budget:shared.loading")}</td></tr>
              : scenarios.length === 0 ? <tr><td colSpan={6} className="p-4 text-center text-muted-foreground">{tr("budget:master.no_scenario")}</td></tr>
              : scenarios.map((s) => (
                <tr key={s.id} data-testid="md-scenario-row" className="border-t border-border/50">
                  <td className="p-2 font-mono">{s.code}</td><td className="font-medium">{s.name}</td><td className="text-muted-foreground">{s.description ?? ""}</td>
                  <td className="text-right tabular-nums">{s.sort_order}</td>
                  <td className="pl-3"><StatusBadge status={s.is_active ? "success" : "neutral"} label={s.is_active ? tr("budget:master.active") : tr("budget:master.inactive")} /></td>
                  <td className="pr-2 text-right whitespace-nowrap">{canEdit && <>
                    <Button size="sm" variant="ghost" className="h-6 text-[10px]" onClick={() => setEdit(s)}>{tr("budget:shared.edit")}</Button>
                    <Button size="sm" variant="ghost" className="h-6 text-[10px]" onClick={() => save.mutate({ ...s, is_active: !s.is_active })}>{s.is_active ? tr("budget:master.deactivate") : tr("budget:master.reactivate")}</Button>
                    <Button size="sm" variant="ghost" className="h-6 text-[10px] text-destructive" onClick={async () => { if ((await appConfirm(tr("budget:master.delete_scenario", { name: s.name })))) remove.mutate(s.id); }}>{tr("budget:shared.delete")}</Button></>}</td>
                </tr>))}
          </tbody>
        </Table>
      </div>
      {!canEdit && <p className="text-[11px] text-muted-foreground">{tr("budget:settings.read_only_code")}</p>}
      {edit && <ScenarioDialog scenario={edit === "new" ? null : edit} pending={save.isPending} onClose={() => setEdit(null)}
        onSave={(v) => save.mutate(v, { onSuccess: () => setEdit(null) })} />}
    </div>
  );
}

function ScenarioDialog({ scenario, pending, onClose, onSave }: { scenario: BudgetScenario | null; pending: boolean; onClose: () => void;
  onSave: (v: { id?: string; code: string; name: string; description: string | null; is_active: boolean; sort_order: number }) => void }) {
  useTranslation("budget");
  const [f, setF] = useState({ code: scenario?.code ?? "", name: scenario?.name ?? "", description: scenario?.description ?? "", sort_order: String(scenario?.sort_order ?? 0) });
  const codeOk = /^[a-z0-9_]{1,30}$/.test(f.code.trim().toLowerCase());
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle className="text-sm">{scenario ? tr("budget:master.edit_scenario") : tr("budget:master.new_scenario")}</DialogTitle>
          <DialogDescription className="text-xs">{tr("budget:master.scenario_desc")}</DialogDescription></DialogHeader>
        <div className="grid grid-cols-3 gap-3">
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="sc-code">{tr("budget:master.code")}</Label><Input id="sc-code" className="h-8 text-xs font-mono" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} /></div>
          <div className="col-span-1 sm:col-span-2 space-y-1.5"><Label className="text-xs" htmlFor="sc-name">{tr("budget:master.label")}</Label><Input id="sc-name" className="h-8 text-xs" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
          <div className="col-span-1 sm:col-span-2 space-y-1.5"><Label className="text-xs" htmlFor="sc-desc">{tr("budget:master.description")}</Label><Input id="sc-desc" className="h-8 text-xs" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></div>
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="sc-order">{tr("budget:master.order")}</Label><Input id="sc-order" type="number" className="h-8 text-xs" value={f.sort_order} onChange={(e) => setF({ ...f, sort_order: e.target.value })} /></div>
        </div>
        {f.code && !codeOk && <p className="text-xs text-destructive">{tr("budget:master.code_invalid")}</p>}
        <DialogFooter><Button variant="outline" size="sm" onClick={onClose}>{tr("budget:shared.cancel")}</Button>
          <Button size="sm" disabled={!codeOk || !f.name.trim() || pending}
            onClick={() => onSave({ id: scenario?.id, code: f.code, name: f.name, description: f.description || null, is_active: scenario?.is_active ?? true, sort_order: Number(f.sort_order) || 0 })}>{tr("budget:shared.save")}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function AccountsTab({ canExport }: { canExport: boolean }) {
  useTranslation("budget");
  const { data: settings } = useBudgetControlSettings();
  const types = settings?.budgetable_types ?? DEFAULT_BUDGET_SETTINGS.budgetable_types;
  const { data: accounts = [], isPending } = useBudgetableAccounts();
  const { data: status = [] } = useBudgetStatus(thisYear);
  const budgeted = useMemo(() => new Set(status.map((r) => r.account_code)), [status]);
  const [q, setQ] = useState("");
  const shown = accounts.filter((a) => !q || a.code.startsWith(q) || a.name.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-2">
        <div className="space-y-1"><Label className="text-xs" htmlFor="md-acc-search">{tr("budget:master.search")}</Label>
          <Input id="md-acc-search" className="h-8 w-56 text-xs max-w-full" placeholder={tr("budget:master.search_placeholder")} value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <p className="text-xs text-muted-foreground"><Trans i18nKey="budget:master.types_line" values={{ types: types.map((t) => TYPE_LABEL[t] ?? t).join(", ") }} components={{ a: <Link className="text-primary underline" to="/budget/settings" /> }} /></p>
        {canExport && <ExportButtons label={tr("budget:master.export_accounts")} filename="comptes-budgetables" sheetName={tr("budget:master.accounts_sheet")}
          rows={shown.map((a) => ({ compte: a.code, intitule: a.name, type: TYPE_LABEL[a.account_type] ?? a.account_type, regroupement: a.is_header ? tr("budget:master.yes_lower") : tr("budget:master.no_lower"), budgete: budgeted.has(a.code) ? tr("budget:master.yes_lower") : tr("budget:master.no_lower") }))}
          columns={[{ key: "compte", header: tr("budget:shared.account"), width: 12 }, { key: "intitule", header: tr("budget:shared.name"), width: 40 }, { key: "type", header: tr("budget:master.type"), width: 16 },
            { key: "regroupement", header: tr("budget:master.grouping"), width: 14 }, { key: "budgete", header: tr("budget:master.in_control_budget", { year: thisYear }), width: 24 }]} />}
      </div>
      <div className="card-elevated overflow-x-auto">
        <Table aria-label={tr("budget:master.accounts_aria")} className="w-full text-xs min-w-[28rem]" data-testid="md-accounts">
          <thead><tr className="bg-muted/30 text-muted-foreground"><th className="text-left p-2">{tr("budget:shared.account")}</th><th className="text-left">{tr("budget:shared.name")}</th><th className="text-left">{tr("budget:master.type")}</th>
            <th className="text-left">{tr("budget:master.side")}</th><th className="text-left pr-2">{tr("budget:master.in_control_budget", { year: thisYear })}</th></tr></thead>
          <tbody>
            {isPending ? <tr><td colSpan={5} className="p-4 text-center text-muted-foreground">{tr("budget:shared.loading")}</td></tr>
              : shown.length === 0 ? <tr><td colSpan={5} className="p-4 text-center text-muted-foreground">{tr("budget:master.no_account")}</td></tr>
              : shown.slice(0, 300).map((a) => (
                <tr key={a.id} data-testid="md-account-row" className="border-t border-border/50">
                  <td className={cn("p-2 font-mono", a.is_header && "font-semibold")}>{a.code}</td><td>{a.name}</td><td>{TYPE_LABEL[a.account_type] ?? a.account_type}</td>
                  <td>{a.normal_balance === "credit" ? tr("budget:master.credit_side") : tr("budget:master.debit_side")}</td><td className="pr-2">{budgeted.has(a.code) ? tr("budget:shared.yes") : "—"}</td>
                </tr>))}
          </tbody>
        </Table>
      </div>
      {shown.length > 300 && <p className="text-[11px] text-muted-foreground">{tr("budget:master.first_300", { n: shown.length })}</p>}
    </div>
  );
}

function SectionsTab() {
  useTranslation("budget");
  const { data: setup, isPending } = useAnalyticsSetup();
  const { data: status = [] } = useBudgetStatus(thisYear);
  const budgeted = useMemo(() => new Set(status.map((r) => r.analytic_value_id).filter(Boolean)), [status]);
  const axes = setup?.axes ?? [];
  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground"><Trans i18nKey="budget:master.sections_intro" components={{ a: <Link className="text-primary underline" to="/settings?tab=analytics" /> }} /></p>
      {isPending ? <p className="text-xs text-muted-foreground">{tr("budget:shared.loading")}</p> : axes.length === 0 ? <p className="text-xs text-muted-foreground">{tr("budget:master.no_axis")}</p> : axes.map((a) => (
        <div key={a.id} className="card-elevated p-3" data-testid="md-axis">
          <p className="text-xs font-semibold mb-2">{a.name} <span className="font-mono text-muted-foreground">({a.code})</span>{!a.active && tr("budget:master.axis_inactive")}</p>
          <Table aria-label={tr("budget:master.sections_aria")} className="w-full text-xs min-w-[28rem]">
            <thead><tr className="text-muted-foreground"><th className="text-left">{tr("budget:shared.section")}</th><th className="text-left">{tr("budget:master.parent")}</th><th className="text-left">{tr("budget:shared.state")}</th><th className="text-left">{tr("budget:master.in_control_budget", { year: thisYear })}</th></tr></thead>
            <tbody>{a.values.map((v) => (
              <tr key={v.id} className="border-t border-border/50" data-testid="md-section-row">
                <td className="py-1"><span className="font-mono">{v.code}</span> {v.name}</td>
                <td>{a.values.find((p) => p.id === v.parentId)?.code ?? "—"}</td>
                <td>{v.active ? tr("budget:master.section_active") : tr("budget:master.section_inactive")}</td><td>{budgeted.has(v.id) ? tr("budget:shared.yes") : "—"}</td>
              </tr>))}</tbody>
          </Table>
        </div>))}
    </div>
  );
}
