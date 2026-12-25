import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { appConfirm } from "@/lib/app-dialogs";
import { Table } from "@/components/ui/table";
import { PageHeader } from "@/components/PageHeader";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";
import { lazyValue, monthNames } from "@/i18n/lazy-value";
import { formatDate, formatNumber } from "@/lib/locale-format";
import { BudgetLineEntriesDialog } from "@/components/BudgetLineEntriesDialog";
import { useSearchParams } from "react-router-dom";
import { Loader2, Plus } from "lucide-react";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { StatusBadge } from "@/components/StatusBadge";
import { ExportButtons } from "@/components/ExportButtons";
import { DocumentPrintButtons } from "@/components/DocumentDetail";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useAuth } from "@/contexts/AuthContext";
import { useMyAccess } from "@/hooks/use-my-access";
import { useGLAccounts } from "@/hooks/use-gl-data";
import {
  useBudgetApprove, useBudgetClose, useBudgetLinesOf, useBudgetList, useBudgetReject, useBudgetReviseLine, useBudgetStatus, useBudgetSubmit,
  useCreateBudgetV73, useDeleteBudgetLine, useSaveBudgetLine, type Budget, type BudgetLine,
  useBudgetControlSettings, useBudgetRevisionDecide, useImportBudgetLines, usePendingBudgetRevisions, useBudgetScenarios, DEFAULT_BUDGET_SETTINGS,
  budgetSituationClosed, useBudgetSectionParents, type BudgetStatusRow,
} from "@/hooks/use-budget-control";
import { exportToXLSX } from "@/lib/xlsx";
import { readTableFile, TABLE_FILE_ACCEPT } from "@/lib/table-file";
import { budgetImportRows } from "@/lib/budget-import";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { useAnalyticsSetup } from "@/hooks/use-analytics-setup";
import { consumptionPct, totals } from "@/lib/budget-forecast";

/*
 * Budget → Transactions (V73, lot B1) : budgets réels (brouillon → soumis → approuvé par une autre
 * personne → clos), lignes compte × période (année ou mois ; un compte couvre ses sous-comptes),
 * révision motivée d'une ligne approuvée, et suivi engagé / réalisé / disponible du budget de contrôle.
 */
const fmt = (n: number) => formatNumber(Number(n || 0), { maximumFractionDigits: 2 });
// Libellés traduits à la lecture (langue courante).
const STATUS: Record<string, [string, string]> = lazyValue<Record<string, [string, string]>>(() => ({
  draft: ["neutral", tr("budget:status.draft")], submitted: ["warning", tr("budget:status.submitted")],
  approved: ["success", tr("budget:status.approved")], closed: ["neutral", tr("budget:status.closed")] }));
const periodLabel = (p: string) => (p.length === 4 ? tr("budget:shared.year_period", { year: p }) : `${monthNames()[Number(p.slice(5, 7)) - 1]} ${p.slice(0, 4)}`);
const year = String(new Date().getFullYear());

export default function BudgetTransactions() {
  useTranslation("budget");
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") === "availability" ? "availability" : "budgets";
  return (
    <PageShell>
      <Breadcrumb items={[{ label: tr("budget:shared.finance") }, { label: tr("budget:shared.module"), href: "/budget" }, { label: tr("budget:tx.breadcrumb") }]} />
      <GuidanceBanner title={tr("budget:tx.guidance_title")} description={tr("budget:tx.guidance_desc")} />
      <PageHeader title={tr("budget:tx.title")} />
      <Tabs value={tab} onValueChange={(value) => setParams({ tab: value as typeof tab })}>
        <TabsList aria-label={tr("budget:tx.tabs_aria")} className="mb-3">
        {([["budgets", tr("budget:tx.tab_budgets")], ["availability", tr("budget:tx.tab_availability")]] as const).map(([v, l]) => (
          <TabsTrigger key={v} value={v} className="gap-1.5">{l}</TabsTrigger>
        ))}
      </TabsList>
        <TabsContent value={tab}>
      {tab === "budgets" ? <BudgetsTab /> : <AvailabilityTab />}
      </TabsContent>
      </Tabs>
    </PageShell>
  );
}

function BudgetsTab() {
  useTranslation("budget");
  const { user } = useAuth();
  const { data: access } = useMyAccess();
  const p = access?.permissions ?? [];
  const can = { manage: p.includes("budget.manage"), approve: p.includes("budget.approve"), export: p.includes("budget.export") };
  const { data: budgets = [], isPending } = useBudgetList();
  const [params] = useSearchParams();
  const [selected, setSelected] = useState<string | null>(params.get("budget"));
  const [creating, setCreating] = useState(false);
  const budget = budgets.find((b) => b.id === selected) ?? budgets[0] ?? null;
  const { data: scenarios = [] } = useBudgetScenarios();
  const scenarioName = new Map(scenarios.map((s) => [s.code, s.name]));
  if (isPending) return <div className="flex justify-center py-10"><Loader2 className="w-5 h-5 animate-spin text-muted-foreground" /></div>;
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between flex-wrap">
        <p className="text-xs text-muted-foreground">{tr("budget:tx.count", { n: budgets.length })}</p>
        {can.manage && <Button size="sm" className="h-8 text-xs gap-1.5" onClick={() => setCreating(true)}><Plus className="w-3.5 h-3.5" /> {tr("budget:tx.new_budget")}</Button>}
      </div>
      <div className="card-elevated overflow-x-auto">
        <Table aria-label={tr("budget:tx.budgets_aria")} className="w-full text-xs min-w-[28rem]" data-testid="budgets">
          <thead><tr className="bg-muted/30 text-muted-foreground"><th className="text-left p-2">{tr("budget:shared.budget")}</th><th className="text-left">{tr("budget:shared.fiscal_year")}</th><th className="text-left">{tr("budget:shared.scenario")}</th><th className="text-right">{tr("budget:shared.total")}</th><th className="text-left pl-3">{tr("budget:shared.state")}</th></tr></thead>
          <tbody>
            {budgets.length === 0 && <tr><td colSpan={5} className="p-4 text-center text-muted-foreground">{tr("budget:tx.none")}</td></tr>}
            {budgets.map((b) => (
              <tr key={b.id} data-testid="budget-row" onClick={() => setSelected(b.id)} className={cn("border-t border-border/50 cursor-pointer hover:bg-muted/30", budget?.id === b.id && "bg-primary/5")}>
                <td className="p-2 font-medium"><Button type="button" variant="link" size="sm" className="h-auto justify-start whitespace-normal p-0 text-left" aria-pressed={budget?.id === b.id} onClick={(event) => { event.stopPropagation(); setSelected(b.id); }}>{b.name}</Button></td><td>{b.fiscal_year}</td><td>{scenarioName.get(b.scenario) ?? b.scenario}</td><td className="text-right tabular-nums">{fmt(b.total_amount)}</td>
                <td className="pl-3 space-x-1"><StatusBadge status={STATUS[b.status][0]} label={STATUS[b.status][1]} />{b.is_control && <StatusBadge status="info" label={tr("budget:tx.control_badge")} />}</td>
              </tr>))}
          </tbody>
        </Table>
      </div>
      {budget && <BudgetDetail budget={budget} can={can} userId={user?.id ?? ""} />}
      {creating && <CreateBudgetDialog onClose={() => setCreating(false)} onCreated={(id) => { setSelected(id); setCreating(false); }} />}
    </div>
  );
}

function CreateBudgetDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  useTranslation("budget");
  const create = useCreateBudgetV73();
  const { data: scenarios = [] } = useBudgetScenarios();
  const active = scenarios.filter((s) => s.is_active);
  const [f, setF] = useState({ name: tr("budget:tx.default_name", { year }), fiscal_year: year, scenario: "" });
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle className="text-sm">{tr("budget:tx.new_budget")}</DialogTitle><DialogDescription className="text-xs">{tr("budget:tx.create_desc")}</DialogDescription></DialogHeader>
        <div className="grid grid-cols-3 gap-3">
          <div className="col-span-1 sm:col-span-2 space-y-1.5"><Label className="text-xs" htmlFor="bg-name">{tr("budget:tx.budget_name")}</Label><Input id="bg-name" className="h-8 text-xs" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="bg-year">{tr("budget:shared.fiscal_year")}</Label><Input id="bg-year" className="h-8 text-xs" maxLength={4} value={f.fiscal_year} onChange={(e) => setF({ ...f, fiscal_year: e.target.value })} /></div>
          <div className="col-span-3 space-y-1.5"><Label className="text-xs" htmlFor="bg-scenario">{tr("budget:shared.scenario")}</Label>
            <select id="bg-scenario" className="w-full h-8 rounded-md border border-input bg-background px-2 text-xs" value={f.scenario} onChange={(e) => setF({ ...f, scenario: e.target.value })}>
              <option value="">{active[0] ? tr("budget:tx.default_scenario_named", { name: active[0].name }) : tr("budget:tx.default_scenario")}</option>
              {active.map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}
            </select>
            <p className="text-[10px] text-muted-foreground">{tr("budget:tx.scenarios_hint")}</p></div>
        </div>
        <DialogFooter><Button variant="outline" size="sm" onClick={onClose}>{tr("budget:shared.cancel")}</Button>
          <Button size="sm" disabled={!f.name.trim() || !/^\d{4}$/.test(f.fiscal_year) || create.isPending} onClick={() => create.mutate({ ...f, scenario: f.scenario || undefined }, { onSuccess: onCreated })}>{tr("budget:tx.create")}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Code de section relu par l'import : « CODE », ou « AXE/CODE » si le code existe sur plusieurs axes. */
function useSectionCodes() {
  const { data: setup } = useAnalyticsSetup();
  return useMemo(() => {
    const all = (setup?.axes ?? []).flatMap((a) => a.values.map((v) => ({ axis: a.code, id: v.id, code: v.code })));
    const count = new Map<string, number>();
    for (const v of all) count.set(v.code.toUpperCase(), (count.get(v.code.toUpperCase()) ?? 0) + 1);
    return new Map(all.map((v) => [v.id, (count.get(v.code.toUpperCase()) ?? 0) > 1 ? `${v.axis}/${v.code}` : v.code]));
  }, [setup]);
}

function BudgetDetail({ budget, can, userId }: { budget: Budget; can: { manage: boolean; approve: boolean; export: boolean }; userId: string }) {
  useTranslation("budget");
  const { data: lines = [] } = useBudgetLinesOf(budget.id);
  const { data: gl = [] } = useGLAccounts();
  const byId = useMemo(() => new Map((gl as any[]).map((g) => [g.id, g])), [gl]);
  const { data: setup } = useAnalyticsSetup();
  const sectionLabel = useMemo(() => new Map((setup?.axes ?? []).flatMap((a) => a.values.map((v) => [v.id, `${v.code} ${v.name}`] as [string, string]))), [setup]);
  const submit = useBudgetSubmit(), approve = useBudgetApprove(), reject = useBudgetReject(), close = useBudgetClose(), del = useDeleteBudgetLine();
  const [edit, setEdit] = useState<BudgetLine | "new" | null>(null);
  const [revise, setRevise] = useState<BudgetLine | null>(null);
  const [rejecting, setRejecting] = useState(false);
  const sectionCode = useSectionCodes();
  const importLines = useImportBudgetLines();
  const { data: settings } = useBudgetControlSettings();
  const { data: pending = [] } = usePendingBudgetRevisions(budget.status === "approved" ? budget.id : null);
  const decide = useBudgetRevisionDecide();
  const [refusing, setRefusing] = useState<string | null>(null);
  // Révision : directe pour l'approbateur ; demande possible pour le préparateur si les paramètres l'organisent.
  const canRevise = can.approve || (can.manage && !!settings?.revision_second_person);
  const draft = budget.status === "draft";
  const modele = () => {
    const types = settings?.budgetable_types ?? DEFAULT_BUDGET_SETTINGS.budgetable_types;
    const accounts = (gl as any[]).filter((g) => g.is_active && types.includes(g.account_type)).sort((a, b) => a.code.localeCompare(b.code));
    const rows = lines.length
      ? lines.map((l) => ({ compte: byId.get(l.gl_account_id)?.code ?? "", intitule: byId.get(l.gl_account_id)?.name ?? "",
          section: l.analytic_value_id ? sectionCode.get(l.analytic_value_id) ?? "" : "", periode: l.period, montant: l.planned_amount as number | string, commentaire: "" }))
      : accounts.map((g) => ({ compte: g.code, intitule: g.name, section: "", periode: budget.fiscal_year, montant: "" as number | string, commentaire: "" }));
    exportToXLSX(rows, [{ key: "compte", header: tr("budget:shared.account"), width: 12 }, { key: "intitule", header: tr("budget:shared.name"), width: 40 }, { key: "section", header: tr("budget:shared.section"), width: 16 },
      { key: "periode", header: tr("budget:shared.period"), width: 12 }, { key: "montant", header: tr("budget:shared.amount"), width: 16 }, { key: "commentaire", header: tr("budget:tx.comment"), width: 30 }],
      `modele-budget-${budget.fiscal_year}`, tr("budget:shared.budget"));
  };
  const importer = async (file: File | undefined) => {
    if (!file) return;
    try {
      const t = await readTableFile(file);
      const r = budgetImportRows(t.records, t.headers, budget.fiscal_year, true);
      if (r.missing.length) { toast.error(tr("budget:tx.import_missing", { columns: r.missing.join(", ") })); return; }
      if (!r.rows.length) { toast.error(tr("budget:shared.import_empty")); return; }
      if (lines.length && !(await appConfirm(tr("budget:tx.import_replace", { existing: lines.length, n: r.rows.length })))) return;
      importLines.mutate({ budget: budget.id, rows: r.rows });
    } catch (e) { toast.error((e as Error).message); }
  };
  const own = userId === budget.created_by || userId === budget.submitted_by;
  return (
    <section aria-label={tr("budget:tx.detail_aria")} className="card-elevated p-4 space-y-3">
      <div className="flex items-start justify-between gap-2 flex-wrap">
        <div><h2 className="text-sm font-semibold">{tr("budget:tx.detail_title", { name: budget.name, year: budget.fiscal_year })}</h2>
          <p className="text-xs text-muted-foreground" data-testid="budget-summary">{tr("budget:tx.summary", { status: STATUS[budget.status][1], control: budget.is_control ? tr("budget:tx.control_suffix") : "", n: lines.length, total: fmt(budget.total_amount) })}</p>
          {budget.status === "submitted" && own && can.approve && <p className="text-[11px] text-muted-foreground">{tr("budget:tx.own_notice")}</p>}</div>
        <div className="flex gap-2 flex-wrap">
          {can.export && <DocumentPrintButtons testId="budget-print" disabled={lines.length === 0} build={() => ({
            title: tr("budget:tx.print_title", { name: budget.name }), fileName: `budget-${budget.fiscal_year}-${budget.name}`, amountInWords: false,
            subtitle: tr("budget:tx.print_subtitle", { year: budget.fiscal_year, status: STATUS[budget.status][1], control: budget.is_control ? tr("budget:tx.control_suffix") : "" }),
            header: [[tr("budget:shared.fiscal_year"), budget.fiscal_year], [tr("budget:tx.status"), STATUS[budget.status][1]], [tr("budget:tx.control_budget"), budget.is_control ? tr("budget:shared.yes") : tr("budget:shared.no")],
              [tr("budget:tx.approved_on"), budget.approved_at ? formatDate(budget.approved_at.slice(0, 10)) : "—"]],
            columns: [{ label: tr("budget:shared.account") }, { label: tr("budget:shared.name") }, { label: tr("budget:shared.section") }, { label: tr("budget:shared.period") }, { label: tr("budget:shared.amount"), align: "right" }],
            rows: lines.map((l) => [byId.get(l.gl_account_id)?.code ?? "", byId.get(l.gl_account_id)?.name ?? "",
              l.analytic_value_id ? sectionLabel.get(l.analytic_value_id) ?? "" : tr("budget:shared.all_sections"), periodLabel(l.period), fmt(l.planned_amount)]),
            footer: [[tr("budget:tx.lines_total"), fmt(lines.reduce((t, l) => t + l.planned_amount, 0)), true]],
            notes: tr("budget:tx.print_notes"),
            signatures: [tr("budget:tx.prepared_by"), tr("budget:tx.approved_by")],
          })} />}
          {can.export && <ExportButtons label={tr("budget:tx.export_budget")} filename={`budget-${budget.fiscal_year}`} sheetName={tr("budget:shared.budget")}
            rows={lines.map((l) => ({ compte: byId.get(l.gl_account_id)?.code ?? "", intitule: byId.get(l.gl_account_id)?.name ?? "",
              section: l.analytic_value_id ? sectionCode.get(l.analytic_value_id) ?? "" : "", periode: l.period, montant: l.planned_amount }))}
            columns={[{ key: "compte", header: tr("budget:shared.account"), width: 12 }, { key: "intitule", header: tr("budget:shared.name"), width: 40 }, { key: "section", header: tr("budget:shared.section"), width: 16 },
              { key: "periode", header: tr("budget:shared.period"), width: 12 }, { key: "montant", header: tr("budget:shared.amount"), width: 16 }]} />}
          {draft && can.manage && <>
            <Button size="sm" variant="outline" className="h-8 text-xs" onClick={modele}>{tr("budget:tx.template")}</Button>
            <Button asChild variant="outline" size="sm"><label className="relative cursor-pointer focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2">
              {importLines.isPending ? tr("budget:shared.importing") : tr("budget:tx.import")}
              <input type="file" className="sr-only" accept={TABLE_FILE_ACCEPT} aria-label={tr("budget:tx.import_aria")}
                onChange={(e) => { void importer(e.target.files?.[0]); e.target.value = ""; }} />
            </label></Button></>}
          {draft && can.manage && <Button size="sm" variant="outline" className="h-8 text-xs" onClick={() => setEdit("new")}>{tr("budget:tx.add_line")}</Button>}
          {draft && can.manage && <Button size="sm" className="h-8 text-xs" disabled={submit.isPending || lines.length === 0} onClick={() => submit.mutate(budget.id)}>{tr("budget:shared.submit")}</Button>}
          {budget.status === "submitted" && can.approve && !own && <>
            <Button size="sm" variant="outline" className="h-8 text-xs" onClick={() => setRejecting(true)}>{tr("budget:tx.send_back")}</Button>
            <Button size="sm" className="h-8 text-xs" disabled={approve.isPending} onClick={() => approve.mutate(budget.id)}>{tr("budget:shared.approve")}</Button></>}
          {budget.status === "approved" && can.approve && <Button size="sm" variant="ghost" className="h-8 text-xs" disabled={close.isPending} onClick={() => close.mutate(budget.id)}>{tr("budget:tx.close")}</Button>}
        </div>
      </div>
      <Table aria-label={tr("budget:tx.lines_aria")} className="w-full text-xs min-w-[28rem]" data-testid="budget-lines">
        <thead><tr className="text-muted-foreground border-b border-border"><th className="text-left p-1">{tr("budget:shared.account")}</th><th className="text-left">{tr("budget:shared.section")}</th><th className="text-left">{tr("budget:shared.period")}</th><th className="text-right">{tr("budget:shared.amount")}</th><th /></tr></thead>
        <tbody>
          {lines.length === 0 && <tr><td colSpan={5} className="p-3 text-center text-muted-foreground">{tr("budget:shared.no_line")}</td></tr>}
          {lines.map((l) => (
            <tr key={l.id} data-testid="budget-line" className="border-b border-border/50">
              <td className="p-1"><span className="font-mono">{byId.get(l.gl_account_id)?.code}</span> {byId.get(l.gl_account_id)?.name}</td>
              <td>{l.analytic_value_id ? sectionLabel.get(l.analytic_value_id) ?? "—" : tr("budget:shared.all_sections")}</td><td>{periodLabel(l.period)}</td>
              <td className="text-right tabular-nums">{fmt(l.planned_amount)}</td>
              <td className="pl-2 text-right whitespace-nowrap">
                {draft && can.manage && <><Button size="sm" variant="ghost" className="h-6 text-[10px]" onClick={() => setEdit(l)}>{tr("budget:shared.edit")}</Button>
                  <Button size="sm" variant="ghost" className="h-6 text-[10px]" onClick={() => del.mutate(l.id)}>{tr("budget:shared.delete")}</Button></>}
                {budget.status === "approved" && canRevise && !pending.some((r) => r.line_id === l.id) &&
                  <Button size="sm" variant="ghost" className="h-6 text-[10px]" onClick={() => setRevise(l)}>{tr("budget:tx.revise")}</Button>}
                {pending.filter((r) => r.line_id === l.id).map((r) => (
                  <span key={r.id} className="inline-flex items-center gap-1" data-testid="budget-revision-pending">
                    <span className="text-[10px] text-warning" title={r.reason}>{tr("budget:tx.revision_requested", { old: fmt(r.old_amount), new: fmt(r.new_amount) })}</span>
                    {can.approve && r.created_by !== userId && <>
                      <Button size="sm" variant="ghost" className="h-6 text-[10px] text-success" disabled={decide.isPending} onClick={() => decide.mutate({ id: r.id, approve: true })}>{tr("budget:shared.validate")}</Button>
                      <Button size="sm" variant="ghost" className="h-6 text-[10px] text-destructive" onClick={() => setRefusing(r.id)}>{tr("budget:shared.refuse")}</Button></>}
                    {r.created_by === userId && <span className="text-[10px] text-muted-foreground">{tr("budget:tx.own_revision")}</span>}
                  </span>))}
              </td>
            </tr>))}
        </tbody>
      </Table>
      {edit && <LineDialog budget={budget} line={edit === "new" ? null : edit} gl={gl as any[]} onClose={() => setEdit(null)} />}
      {revise && <ReviseDialog line={revise} label={byId.get(revise.gl_account_id)?.code ?? ""} onClose={() => setRevise(null)} />}
      {refusing && <ReasonDialog title={tr("budget:tx.refuse_revision")} action={tr("budget:shared.refuse")} onClose={() => setRefusing(null)}
        onConfirm={(r) => decide.mutate({ id: refusing, approve: false, comment: r }, { onSuccess: () => setRefusing(null) })} />}
      {rejecting && <ReasonDialog title={tr("budget:tx.reject_title")} action={tr("budget:tx.send_back")} onClose={() => setRejecting(false)} onConfirm={(r) => reject.mutate({ id: budget.id, reason: r }, { onSuccess: () => setRejecting(false) })} />}
    </section>
  );
}

function LineDialog({ budget, line, gl, onClose }: { budget: Budget; line: BudgetLine | null; gl: any[]; onClose: () => void }) {
  useTranslation("budget");
  const save = useSaveBudgetLine();
  const { data: settings } = useBudgetControlSettings();
  const types = settings?.budgetable_types ?? DEFAULT_BUDGET_SETTINGS.budgetable_types;
  const accounts = gl.filter((g) => g.is_active && types.includes(g.account_type)).sort((a, b) => a.code.localeCompare(b.code));
  const [f, setF] = useState({ account: line?.gl_account_id ?? "", period: line?.period ?? budget.fiscal_year, amount: line ? String(line.planned_amount) : "",
    section: line?.analytic_value_id ?? "" });
  const n = Number(f.amount.replace(",", "."));
  const { data: setup } = useAnalyticsSetup();
  const axes = (setup?.axes ?? []).filter((a) => a.active);
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-lg">
        <DialogHeader><DialogTitle className="text-sm">{line ? tr("budget:tx.edit_line") : tr("budget:tx.new_line")}</DialogTitle>
          <DialogDescription className="text-xs">{tr("budget:tx.line_desc")}</DialogDescription></DialogHeader>
        <div className="grid grid-cols-3 gap-3">
          <div className="col-span-3 space-y-1.5"><Label className="text-xs" htmlFor="bl-account">{tr("budget:shared.account")}</Label>
            <select id="bl-account" className="w-full h-8 rounded-md border border-input bg-background px-2 text-xs" value={f.account} onChange={(e) => setF({ ...f, account: e.target.value })}>
              <option value="">{tr("budget:shared.choose")}</option>{accounts.map((g) => <option key={g.id} value={g.id}>{g.code} — {g.name}</option>)}</select></div>
          {axes.length > 0 && <div className="col-span-3 space-y-1.5"><Label className="text-xs" htmlFor="bl-section">{tr("budget:shared.analytic_section")}</Label>
            <select id="bl-section" className="w-full h-8 rounded-md border border-input bg-background px-2 text-xs" value={f.section} onChange={(e) => setF({ ...f, section: e.target.value })}>
              <option value="">{tr("budget:tx.all_sections_option")}</option>
              {axes.map((a) => <optgroup key={a.id} label={a.name}>{a.values.filter((v) => v.active).map((v) => <option key={v.id} value={v.id}>{v.code} — {v.name}</option>)}</optgroup>)}
            </select>
            <p className="text-[10px] text-muted-foreground">{tr("budget:tx.section_hint")}</p></div>}
          <div className="col-span-1 sm:col-span-2 space-y-1.5"><Label className="text-xs" htmlFor="bl-period">{tr("budget:shared.period")}</Label>
            <select id="bl-period" className="w-full h-8 rounded-md border border-input bg-background px-2 text-xs" value={f.period} onChange={(e) => setF({ ...f, period: e.target.value })}>
              <option value={budget.fiscal_year}>{periodLabel(budget.fiscal_year)}</option>
              {monthNames().map((m, i) => <option key={m} value={`${budget.fiscal_year}-${String(i + 1).padStart(2, "0")}`}>{m} {budget.fiscal_year}</option>)}</select></div>
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="bl-amount">{tr("budget:shared.amount")}</Label><Input id="bl-amount" inputMode="decimal" className="h-8 text-xs text-right" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></div>
        </div>
        <DialogFooter><Button variant="outline" size="sm" onClick={onClose}>{tr("budget:shared.cancel")}</Button>
          <Button size="sm" disabled={!f.account || !(n >= 0) || f.amount === "" || save.isPending}
            onClick={() => save.mutate({ id: line?.id, budget_id: budget.id, gl_account_id: f.account, period: f.period, planned_amount: n, analytic_value_id: f.section || null }, { onSuccess: onClose })}>{tr("budget:shared.save")}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ReviseDialog({ line, label, onClose }: { line: BudgetLine; label: string; onClose: () => void }) {
  useTranslation("budget");
  const revise = useBudgetReviseLine();
  const [amount, setAmount] = useState(String(line.planned_amount));
  const [reason, setReason] = useState("");
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle className="text-sm">{tr("budget:tx.revise_title", { label, period: periodLabel(line.period) })}</DialogTitle>
          <DialogDescription className="text-xs">{tr("budget:tx.revise_desc")}</DialogDescription></DialogHeader>
        <div className="grid grid-cols-3 gap-3">
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="rv-amount">{tr("budget:tx.new_amount")}</Label><Input id="rv-amount" inputMode="decimal" className="h-8 text-xs text-right" value={amount} onChange={(e) => setAmount(e.target.value)} /></div>
          <div className="col-span-1 sm:col-span-2 space-y-1.5"><Label className="text-xs" htmlFor="rv-reason">{tr("budget:shared.reason")}</Label><Input id="rv-reason" className="h-8 text-xs" value={reason} onChange={(e) => setReason(e.target.value)} /></div>
        </div>
        <DialogFooter><Button variant="outline" size="sm" onClick={onClose}>{tr("budget:shared.cancel")}</Button>
          <Button size="sm" disabled={!reason.trim() || revise.isPending} onClick={() => revise.mutate({ line: line.id, amount: Number(amount.replace(",", ".")), reason }, { onSuccess: onClose })}>{tr("budget:tx.revise")}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ReasonDialog({ title, action, onClose, onConfirm }: { title: string; action: string; onClose: () => void; onConfirm: (reason: string) => void }) {
  useTranslation("budget");
  const [reason, setReason] = useState("");
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle className="text-sm">{title}</DialogTitle><DialogDescription className="text-xs">{tr("budget:tx.reason_required")}</DialogDescription></DialogHeader>
        <div className="space-y-1.5"><Label className="text-xs" htmlFor="rs-reason">{tr("budget:shared.reason")}</Label><Input id="rs-reason" className="h-8 text-xs" value={reason} onChange={(e) => setReason(e.target.value)} /></div>
        <DialogFooter><Button variant="outline" size="sm" onClick={onClose}>{tr("budget:shared.cancel")}</Button><Button size="sm" disabled={!reason.trim()} onClick={() => onConfirm(reason.trim())}>{action}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function AvailabilityTab() {
  useTranslation("budget");
  const [fy, setFy] = useState(year);
  const { data: rows = [], isFetching, error } = useBudgetStatus(fy);
  const canExport = (useMyAccess().data?.permissions ?? []).includes("budget.export");
  // Totaux sur les lignes non couvertes par une autre (« 60 » et « 601 », une section et le budget général, ou une section mère et sa fille, ne s'additionnent pas).
  const parents = useBudgetSectionParents();
  const total = totals(rows, "expense", parents);
  const { data: budgets = [] } = useBudgetList();
  const closed = rows.length > 0 && budgetSituationClosed(budgets, fy);
  const [entriesOf, setEntriesOf] = useState<BudgetStatusRow | null>(null);
  return (
    <div className="space-y-3">
      <div className="flex items-end gap-2 flex-wrap">
        <div className="space-y-1"><Label className="text-xs" htmlFor="av-year">{tr("budget:shared.fiscal_year")}</Label><Input id="av-year" className="h-8 text-xs w-24 max-w-full" maxLength={4} value={fy} onChange={(e) => setFy(e.target.value)} /></div>
        {canExport && <ExportButtons label={tr("budget:tx.export_tracking")} filename={`suivi-budgetaire-${fy}`} sheetName={tr("budget:tx.tracking_sheet")}
          rows={rows.map((r) => ({ compte: r.account_code, intitule: r.account_name, section: r.analytic_code ? `${r.analytic_code} ${r.analytic_name}` : tr("budget:shared.all_sections"), periode: periodLabel(r.period),
            budget: r.planned, preengage: r.precommitted, engage: r.committed, realise: r.actual, disponible: r.available }))}
          columns={[{ key: "compte", header: tr("budget:shared.account"), width: 12 }, { key: "intitule", header: tr("budget:shared.name"), width: 36 }, { key: "section", header: tr("budget:shared.section"), width: 24 }, { key: "periode", header: tr("budget:shared.period"), width: 18 },
            { key: "budget", header: tr("budget:shared.budget"), width: 16 }, { key: "preengage", header: tr("budget:shared.precommitted"), width: 16 }, { key: "engage", header: tr("budget:shared.committed"), width: 16 }, { key: "realise", header: tr("budget:shared.actual"), width: 16 },
            { key: "disponible", header: tr("budget:shared.available"), width: 16 }]} />}
      </div>
      {error && <p className="text-xs text-destructive" role="alert">{(error as Error).message}</p>}
      {closed && <p className="text-xs text-muted-foreground" role="status" data-testid="budget-closed-notice">{tr("budget:shared.closed_notice")}</p>}
      {isFetching ? <Loader2 className="w-4 h-4 animate-spin" /> : (
        <div className="card-elevated overflow-x-auto">
          <Table aria-label={tr("budget:tx.availability_aria")} className="w-full text-xs min-w-[56rem]" data-testid="budget-availability">
            <thead><tr className="bg-muted/30 text-muted-foreground"><th className="text-left p-2">{tr("budget:shared.account")}</th><th className="text-left">{tr("budget:shared.section")}</th><th className="text-left">{tr("budget:shared.period")}</th><th className="text-right">{tr("budget:shared.budget")}</th>
              <th className="text-right">{tr("budget:shared.precommitted")}</th><th className="text-right">{tr("budget:shared.committed")}</th><th className="text-right">{tr("budget:shared.actual")}</th><th className="text-right">{tr("budget:shared.available")}</th><th className="text-right pr-2">{tr("budget:tx.consumed")}</th></tr></thead>
            <tbody>
              {rows.length === 0 && <tr><td colSpan={9} className="p-4 text-center text-muted-foreground">{tr("budget:shared.no_control_budget", { year: fy })}</td></tr>}
              {rows.map((r) => {
                const pct = Math.round(consumptionPct(r) ?? 0);
                return (
                  <tr key={r.line_id} data-testid="budget-availability-row" className="border-t border-border/50">
                    <td className="p-2"><span className="font-mono">{r.account_code}</span> {r.account_name}</td>
                    <td>{r.analytic_code ? `${r.analytic_code} ${r.analytic_name}` : tr("budget:shared.all_sections")}</td><td>{periodLabel(r.period)}</td>
                    <td className="text-right tabular-nums">{fmt(r.planned)}</td><td className="text-right tabular-nums">{fmt(r.precommitted)}</td>
                    <td className="text-right tabular-nums">{fmt(r.committed)}</td>
                    <td className="text-right tabular-nums"><Button type="button" variant="link" size="sm" className="h-auto p-0 text-xs tabular-nums" data-testid="budget-line-entries-open"
                      title={tr("budget:entries.open_title")} onClick={() => setEntriesOf(r)}>{fmt(r.actual)}</Button></td>
                    <td className={cn("text-right tabular-nums font-medium", r.available < 0 && "text-destructive")}>{fmt(r.available)}</td>
                    <td className={cn("text-right tabular-nums pr-2", pct > 100 ? "text-destructive" : pct > 90 ? "text-warning" : "")}>{tr("budget:shared.pct", { n: pct })}</td>
                  </tr>);
              })}
              {rows.length > 0 && <tr className="border-t border-border font-semibold bg-muted/20"><td className="p-2" colSpan={3} title={tr("budget:shared.total_title")}>{tr("budget:shared.total_no_double")}</td>
                <td className="text-right tabular-nums">{fmt(total.planned)}</td><td className="text-right tabular-nums">{fmt(total.precommitted)}</td>
                <td className="text-right tabular-nums">{fmt(total.committed)}</td><td className="text-right tabular-nums">{fmt(total.actual)}</td>
                <td className="text-right tabular-nums">{fmt(total.available)}</td><td /></tr>}
            </tbody>
          </Table>
        </div>
      )}
      {entriesOf && <BudgetLineEntriesDialog lineId={entriesOf.line_id} onClose={() => setEntriesOf(null)}
        label={`${entriesOf.account_code} ${entriesOf.account_name}${entriesOf.analytic_code ? ` · ${entriesOf.analytic_code}` : ""} — ${periodLabel(entriesOf.period)}`} />}
    </div>
  );
}
