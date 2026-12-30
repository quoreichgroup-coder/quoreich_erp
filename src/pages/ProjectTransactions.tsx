import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { appPrompt } from "@/lib/app-dialogs";
import { PageHeader } from "@/components/PageHeader";
import { Table } from "@/components/ui/table";
import { LedgerList, amount, day, text } from "@/components/ledger-grid";
import { useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { StatusBadge } from "@/components/StatusBadge";
import { ExportButtons } from "@/components/ExportButtons";
import { DocumentPrintButtons } from "@/components/DocumentDetail";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Loader2, Trash2 } from "lucide-react";
import { useMyAccess } from "@/hooks/use-my-access";
import { useGLAccounts } from "@/hooks/use-gl-data";
import { useProjectBudget, useProjectLedger, useProjectOpenDocuments, useProjectSectionBudgets, useProjectSettings, useProjects, useSaveProjectBudgetLine,
  useSetProjectStatus, type Project } from "@/hooks/use-projects";
import { PROJECT_STATUS, ledgerAmounts, projectIndicators } from "@/lib/projects";
import { i18n, tr } from "@/i18n";
import { formatDate, formatNumber } from "@/lib/locale-format";

/*
 * Projets → Transactions : pour un projet, ses chiffres (budget, réalisé, engagé, disponible, marge, porté à
 * l'actif), son budget par compte et les budgets par section du module Budget, son grand livre (écritures
 * comptabilisées portant sa section, sur une période) et son cycle (démarrer, suspendre, clôturer après revue
 * des pièces en cours, rouvrir). Les coûts ne se saisissent pas ici : ils viennent des pièces.
 */
const fmt = (n: number) => formatNumber(n, { maximumFractionDigits: 2 });
/** Libellé du catalogue commun du grand livre (toutes les origines d'écriture), sinon le code brut. */
const known = (key: string, code: string) => (i18n.exists(`${key}.${code}`) ? tr(`${key}.${code}`) : code);
const sourceName = (code: string) => known("common:gl_labels.sources", code);
const kindName = (code: string) => known("projects:close.kinds", code);
const openStatusName = (code: string) => known("projects:close.statuses", code);

function CloseDialog({ p, onClose, onClosed }: { p: Project; onClose: () => void; onClosed: () => void }) {
  useTranslation("projects");
  const set = useSetProjectStatus();
  const settings = useProjectSettings();
  const control = settings.data?.close_control ?? "warn";
  // Réglage « Ignorer » : la liste n'est pas chargée.
  const docs = useProjectOpenDocuments(p.id, !settings.isPending && control !== "off");
  const [reason, setReason] = useState("");
  const rows = docs.data ?? [];
  const checking = settings.isPending || (control !== "off" && docs.isPending);
  const blocked = control === "block" && (checking || Boolean(docs.error) || rows.length > 0);
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-2xl" data-testid="project-close-dialog" onCloseAutoFocus={(e) => { e.preventDefault(); onClosed(); }}>
        <DialogHeader>
          <DialogTitle className="text-sm">{tr("projects:close.title", { code: p.project_code })}</DialogTitle>
          <DialogDescription className="text-xs">{tr("projects:close.desc")}</DialogDescription>
        </DialogHeader>
        {control !== "off" && (
          <div className="space-y-2">
            <h4 className="text-xs font-semibold">{tr("projects:close.open_documents")}</h4>
            {checking ? <div className="flex justify-center py-4"><Loader2 className="w-4 h-4 animate-spin" /></div>
              : docs.error ? <p className="text-xs text-destructive" role="alert">{(docs.error as Error).message}</p>
              : rows.length === 0 ? <p className="text-xs text-muted-foreground" data-testid="project-open-documents-none">{tr("projects:close.none")}</p> : (
                <div className="max-h-64 overflow-auto border border-border rounded-md">
                  <Table aria-label={tr("projects:close.open_documents")} className="w-full text-xs min-w-[30rem]" data-testid="project-open-documents">
                    <thead><tr className="bg-muted/30 text-muted-foreground"><th className="text-left p-2">{tr("projects:close.kind")}</th><th className="text-left">{tr("projects:close.number")}</th>
                      <th className="text-left">{tr("projects:shared.status")}</th><th className="text-left">{tr("projects:shared.date")}</th><th className="text-right pr-3">{tr("projects:shared.amount")}</th></tr></thead>
                    <tbody>
                      {rows.map((d) => (
                        <tr key={`${d.kind}-${d.doc_id}`} className="border-t border-border/50" data-testid="project-open-document">
                          <td className="p-2">{kindName(d.kind)}</td><td className="font-mono">{d.doc_number ?? "—"}</td><td>{openStatusName(d.doc_status)}</td>
                          <td className="tabular-nums">{formatDate(d.doc_date)}</td><td className="text-right tabular-nums pr-3">{fmt(d.amount)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </Table>
                </div>
              )}
            {!checking && rows.length > 0 && (
              <p className={`text-xs ${control === "block" ? "text-destructive" : "text-warning"}`} role={control === "block" ? "alert" : undefined} data-testid="project-close-notice">
                {control === "block" ? tr("projects:close.blocked", { n: rows.length }) : tr("projects:close.warned", { n: rows.length })}</p>
            )}
          </div>
        )}
        <div className="space-y-1">
          <label htmlFor="pj-close-reason" className="text-xs font-medium">{tr("projects:close.reason")}</label>
          <Input id="pj-close-reason" className="h-8 text-xs" value={reason} onChange={(e) => setReason(e.target.value)} />
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={onClose}>{tr("projects:shared.cancel")}</Button>
          <Button size="sm" data-testid="project-close-confirm" disabled={blocked || !reason.trim() || set.isPending}
            onClick={() => set.mutate({ id: p.id, status: "closed", reason: reason.trim() }, { onSuccess: onClose })}>{tr("projects:close.confirm")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function StatusActions({ p }: { p: Project }) {
  useTranslation("projects");
  const set = useSetProjectStatus();
  const { data: access } = useMyAccess();
  const perms = new Set(access?.permissions ?? []);
  const [closing, setClosing] = useState(false);
  // Dialogue contrôlé, sans déclencheur Radix : le bouton d'origine reprend le focus à la fermeture.
  const closeTrigger = useRef<HTMLButtonElement | null>(null);
  const ask = async (status: Project["status"], label: string, needReason: boolean) => {
    const reason = needReason ? (await appPrompt(tr("projects:transactions.reason_prompt", { action: label }))) : null;
    if (needReason && !(reason && reason.trim())) return;
    set.mutate({ id: p.id, status, reason: reason?.trim() });
  };
  return (
    <div className="flex flex-wrap gap-1" data-testid="project-status-actions">
      {p.status === "planned" && perms.has("projects.manage") && <Button size="sm" disabled={set.isPending} onClick={() => ask("active", tr("projects:transactions.start"), false)}>{tr("projects:transactions.start")}</Button>}
      {perms.has("projects.close") && p.status === "active" && <Button size="sm" variant="outline" disabled={set.isPending} onClick={() => ask("on_hold", tr("projects:transactions.hold"), true)}>{tr("projects:transactions.hold")}</Button>}
      {perms.has("projects.close") && ["active", "on_hold"].includes(p.status) && <Button size="sm" variant="outline" disabled={set.isPending}
        onClick={(e) => { closeTrigger.current = e.currentTarget; setClosing(true); }}>{tr("projects:transactions.close")}</Button>}
      {perms.has("projects.close") && ["on_hold", "closed"].includes(p.status) && <Button size="sm" variant="outline" disabled={set.isPending} onClick={() => ask("active", tr("projects:transactions.reopen"), false)}>{p.status === "closed" ? tr("projects:transactions.reopen") : tr("projects:transactions.resume")}</Button>}
      {perms.has("projects.close") && p.status === "planned" && <Button size="sm" variant="ghost" className="text-destructive" disabled={set.isPending} onClick={() => ask("cancelled", tr("projects:transactions.cancel_project"), true)}>{tr("projects:shared.cancel")}</Button>}
      {closing && <CloseDialog p={p} onClose={() => setClosing(false)} onClosed={() => closeTrigger.current?.focus()} />}
    </div>
  );
}

function Budget({ p }: { p: Project }) {
  useTranslation("projects");
  const { data: lines = [] } = useProjectBudget(p.id);
  const { data: gl = [] } = useGLAccounts();
  const save = useSaveProjectBudgetLine();
  const { data: access } = useMyAccess();
  const can = (access?.permissions ?? []).includes("projects.budget") && !["closed", "cancelled"].includes(p.status);
  const [n, setN] = useState({ account: "", amount: "" });
  const acc = new Map((gl as any[]).map((g) => [g.id, g]));
  const choices = (gl as any[]).filter((g) => g.is_active && ["expense", "revenue"].includes(g.account_type));
  return (
    <section className="bg-card border border-border rounded-lg p-4 space-y-2" aria-label={tr("projects:transactions.budget_aria")} data-testid="project-budget">
      <h3 className="text-sm font-semibold">{tr("projects:transactions.budget_title")} <span className="text-xs font-normal text-muted-foreground">{tr("projects:transactions.budget_hint")}</span></h3>
      <Table aria-label={tr("projects:transactions.budget_table_aria")} className="w-full text-xs min-w-[28rem]">
        <thead><tr className="text-muted-foreground"><th className="text-left">{tr("projects:shared.account")}</th><th className="text-left">{tr("projects:transactions.nature")}</th><th className="text-right">{tr("projects:shared.amount")}</th><th /></tr></thead>
        <tbody>
          {lines.length === 0 && <tr><td colSpan={4} className="py-2 text-muted-foreground">{tr("projects:transactions.no_budget_line")}</td></tr>}
          {lines.map((l) => {
            const g = acc.get(l.gl_account_id);
            return (
              <tr key={l.id} className="border-t border-border/50" data-testid="project-budget-line">
                <td className="py-1">{g ? `${g.code} — ${g.name}` : "—"}</td><td>{g?.account_type === "revenue" ? tr("projects:shared.revenue") : tr("projects:shared.expense")}</td>
                <td className="text-right">{can ? <Input aria-label={tr("projects:transactions.amount_of", { code: g?.code ?? "" })} defaultValue={String(l.amount)} inputMode="decimal" className="h-7 w-32 text-xs text-right ml-auto max-w-full"
                  onBlur={(e) => { const v = Number(e.target.value.replace(/\s/g, "").replace(",", ".")); if (v !== l.amount && v >= 0) save.mutate({ id: l.id, project_id: p.id, gl_account_id: l.gl_account_id, amount: v }); }} />
                  : <span className="tabular-nums">{fmt(l.amount)}</span>}</td>
                <td className="text-right">{can && <Button size="icon" variant="ghost" className="h-7 w-7" aria-label={tr("projects:transactions.remove_of", { code: g?.code ?? "" })} onClick={() => save.mutate({ id: l.id, project_id: p.id, gl_account_id: l.gl_account_id, amount: 0, remove: true })}><Trash2 className="w-3.5 h-3.5" /></Button>}</td>
              </tr>
            );
          })}
        </tbody>
      </Table>
      {can && (
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-0 max-w-full space-y-1"><label htmlFor="pjb-account" className="text-[11px] text-muted-foreground">{tr("projects:shared.account")}</label>
            <select id="pjb-account" className="h-8 rounded-md border border-input bg-background px-2 text-xs w-72 max-w-full" value={n.account} onChange={(e) => setN({ ...n, account: e.target.value })}>
              <option value="">{tr("projects:shared.choose")}</option>{choices.filter((g) => !lines.some((l) => l.gl_account_id === g.id)).map((g) => <option key={g.id} value={g.id}>{g.code} — {g.name}</option>)}</select></div>
          <div className="space-y-1"><label htmlFor="pjb-amount" className="text-[11px] text-muted-foreground">{tr("projects:shared.amount")}</label>
            <Input id="pjb-amount" inputMode="decimal" className="h-8 w-32 text-xs text-right max-w-full" value={n.amount} onChange={(e) => setN({ ...n, amount: e.target.value })} /></div>
          <Button size="sm" className="h-8 text-xs" disabled={!n.account || !n.amount || save.isPending}
            onClick={() => save.mutate({ project_id: p.id, gl_account_id: n.account, amount: Number(n.amount.replace(/\s/g, "").replace(",", ".")) }, { onSuccess: () => setN({ account: "", amount: "" }) })}>{tr("projects:transactions.add_to_budget")}</Button>
        </div>
      )}
    </section>
  );
}

/** Budgets approuvés du module Budget portant la section du projet : le contrôle bloquant est le leur (V473). */
function SectionBudgets({ p }: { p: Project }) {
  useTranslation("projects");
  const { data: rows = [] } = useProjectSectionBudgets(p.id);
  if (rows.length === 0) return null;
  return (
    <section className="bg-card border border-border rounded-lg p-4 space-y-2" aria-label={tr("projects:section_budgets.title")} data-testid="project-section-budgets">
      <h3 className="text-sm font-semibold">{tr("projects:section_budgets.title")}</h3>
      <p className="text-xs text-muted-foreground">{tr("projects:section_budgets.hint")}</p>
      <Table aria-label={tr("projects:section_budgets.title")} className="w-full text-xs min-w-[28rem]">
        <thead><tr className="text-muted-foreground"><th className="text-left">{tr("projects:section_budgets.fiscal_year")}</th><th className="text-left">{tr("projects:shared.budget")}</th><th className="text-left" />
          <th className="text-right">{tr("projects:section_budgets.planned")}</th></tr></thead>
        <tbody>
          {rows.map((b) => (
            <tr key={b.budget_id} className="border-t border-border/50" data-testid="project-section-budget">
              <td className="py-1 tabular-nums">{b.fiscal_year}</td>
              <td><Link className="text-primary underline" to={`/budget/transactions?budget=${b.budget_id}`}>{b.budget_name}</Link></td>
              <td>{b.is_control && <StatusBadge status="info" label={tr("projects:section_budgets.control")} />}</td>
              <td className="text-right tabular-nums">{fmt(b.planned)}</td>
            </tr>
          ))}
        </tbody>
      </Table>
    </section>
  );
}

export default function ProjectTransactions() {
  const { i18n: current } = useTranslation("projects");
  const [params, setParams] = useSearchParams();
  const { data: projects = [], isLoading } = useProjects();
  const pickedId = params.get("project") ?? projects.find((p) => p.status === "active")?.id ?? projects[0]?.id ?? null;
  const tab = params.get("tab") === "posting" ? "posting" : "suivi";
  const p = projects.find((x) => x.id === pickedId) ?? null;
  const [period, setPeriod] = useState({ from: "", to: "" });
  const ledger = useProjectLedger(p?.id ?? null, period.from, period.to);
  const { data: access } = useMyAccess();
  const canExport = (access?.permissions ?? []).includes("projects.export");
  const i = p ? projectIndicators(p) : null;
  const language = current.language;
  const rows = useMemo(() => (ledger.data ?? []).map((r, k) => ({ key: String(k), entryId: r.entry_id, piece: r.piece_number, date: r.entry_date, journal: r.journal_code, origine: sourceName(r.source),
    compte: r.account_code, intitule: r.account_name, libelle: r.description,
    etat: r.entry_status === "pending" ? tr("projects:transactions.entry_pending") : "", ...ledgerAmounts(r) })),
    // Les libellés d'origine suivent la langue courante.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ledger.data, language]);
  const capitalized = p?.capitalized ?? 0;
  const filtered = Boolean(period.from || period.to);
  const cards: { key: string; label: string; value: number; signed?: boolean; testId?: string }[] = p && i ? [
    { key: "budget_costs", label: tr("projects:shared.budget_costs"), value: p.budget_costs }, { key: "actual", label: tr("projects:shared.actual"), value: p.actual_costs },
    { key: "committed", label: tr("projects:shared.committed"), value: p.committed }, { key: "available", label: tr("projects:shared.available"), value: i.available, signed: true },
    { key: "actual_revenue", label: tr("projects:shared.actual_revenue"), value: p.actual_revenue }, { key: "margin", label: tr("projects:shared.margin"), value: i.margin, signed: true },
    // Porté à l'actif (V472) : distinct du réalisé, affiché seulement s'il existe.
    ...(capitalized !== 0 ? [{ key: "capitalized", label: tr("projects:shared.capitalized"), value: capitalized, testId: "project-capitalized" }] : []),
  ] : [];
  type LedgerLine = (typeof rows)[number];
  // Impression et export suivent les lignes filtrées de la liste.
  const exportButtons = (shown: typeof rows) => p && i && (
              <div className="flex gap-2 flex-wrap">
                <DocumentPrintButtons testId="project-statement-print" build={() => ({
                  title: tr("projects:transactions.print_title", { code: p.project_code }), fileName: `situation-projet-${p.project_code}`, amountInWords: false, orientation: "landscape",
                  header: [[tr("projects:shared.project"), `${p.project_code} — ${p.name}`], [tr("projects:shared.customer"), p.customer?.name ?? "—"], [tr("projects:shared.status"), PROJECT_STATUS[p.status][1]], [tr("projects:transactions.print_period"), `${p.start_date ?? "—"} → ${p.end_date ?? "—"}`],
                    ...(filtered ? [[tr("projects:transactions.print_entries_period"), `${period.from || "—"} → ${period.to || "—"}`] as [string, string]] : [])],
                  columns: [{ label: tr("projects:shared.piece") }, { label: tr("projects:shared.date") }, { label: tr("projects:shared.origin") }, { label: tr("projects:shared.account") }, { label: tr("projects:shared.label") },
                    { label: tr("projects:shared.expense"), align: "right" }, { label: tr("projects:shared.revenue"), align: "right" }, { label: tr("projects:transactions.other_account"), align: "right" }],
                  rows: shown.map((r) => [r.piece, r.date, r.origine, `${r.compte} ${r.intitule}`, r.libelle ?? "", r.charge ? fmt(r.charge) : "", r.produit ? fmt(r.produit) : "", r.autre ? fmt(r.autre) : ""]),
                  footer: [[tr("projects:shared.budget_costs"), fmt(p.budget_costs)], [tr("projects:shared.actual"), fmt(p.actual_costs)], [tr("projects:shared.committed"), fmt(p.committed)], [tr("projects:shared.available"), fmt(i.available), true],
                    [tr("projects:shared.actual_revenue"), fmt(p.actual_revenue)], [tr("projects:shared.margin"), fmt(i.margin), true],
                    ...(capitalized !== 0 ? [[tr("projects:shared.capitalized"), fmt(capitalized)] as [string, string]] : [])],
                  signatures: [tr("projects:transactions.sign_manager"), tr("projects:transactions.sign_controller")],
                })} />
                <ExportButtons label={tr("projects:transactions.export")} rows={shown} columns={[{ key: "piece", header: tr("projects:shared.piece") }, { key: "date", header: tr("projects:shared.date") }, { key: "journal", header: tr("projects:transactions.journal") },
                  { key: "origine", header: tr("projects:shared.origin") }, { key: "compte", header: tr("projects:shared.account") }, { key: "intitule", header: tr("projects:shared.name") }, { key: "libelle", header: tr("projects:shared.label") },
                  { key: "etat", header: tr("projects:shared.status") }, { key: "charge", header: tr("projects:shared.expense") }, { key: "produit", header: tr("projects:shared.revenue") }, { key: "autre", header: tr("projects:transactions.other_account") }]} filename={`ecritures-projet-${p.project_code}`} />
              </div>
  );
  return (
    <PageShell>
      <Breadcrumb items={[{ label: tr("projects:shared.finance") }, { label: tr("projects:shared.module"), href: "/projects" }, { label: tr("projects:transactions.breadcrumb") }]} />
      <GuidanceBanner title={tr("projects:transactions.guidance_title")} description={tr("projects:transactions.guidance_desc")} />
      <PageHeader title={tr("projects:transactions.title")} />
      <Tabs value={tab} onValueChange={(value) => setParams((x) => { x.set("tab", value as typeof tab); return x; }, { replace: true })}>
        <TabsList aria-label={tr("projects:transactions.tabs_aria")} className="mb-3">
        {([["suivi", tr("projects:transactions.tab_follow")], ["posting", tr("projects:transactions.tab_posting")]] as const).map(([k, l]) => (
          <TabsTrigger key={k} value={k} className="gap-1.5">{l}</TabsTrigger>
        ))}
      </TabsList>
        <TabsContent value={tab}>
      {tab === "posting" ? (
        <div className="bg-card border border-border rounded-lg p-4 text-xs text-muted-foreground max-w-3xl space-y-2" data-testid="project-posting">
          <p>{tr("projects:transactions.posting_p1_before")} <strong>{tr("projects:transactions.posting_section")}</strong> {tr("projects:transactions.posting_p1_after")}</p>
          <p>{tr("projects:transactions.posting_p2")}{" "}
            <Link className="text-primary underline" to="/settings?tab=posting">{tr("projects:transactions.posting_link_central")}</Link> ;{" "}
            <Link className="text-primary underline" to="/projects/settings">{tr("projects:transactions.posting_link_axis")}</Link>.</p>
        </div>
      ) : (<>
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div className="min-w-0 max-w-full space-y-1"><label htmlFor="pj-pick" className="text-xs text-muted-foreground">{tr("projects:shared.project")}</label>
          <select id="pj-pick" className="h-9 rounded-md border border-input bg-background px-2 text-sm w-80 max-w-full" value={pickedId ?? ""} onChange={(e) => setParams((x) => { x.set("project", e.target.value); return x; }, { replace: true })}>
            {projects.map((x) => <option key={x.id} value={x.id}>{x.project_code} — {x.name}</option>)}</select></div>
        {p && <StatusActions p={p} />}
      </div>
      {isLoading ? <div className="flex justify-center py-12"><Loader2 className="w-5 h-5 animate-spin" /></div> : !p || !i ? <p className="text-sm text-muted-foreground">{tr("projects:transactions.no_project")}</p> : (
        <>
          <div className="flex items-center gap-2 text-xs"><StatusBadge status={PROJECT_STATUS[p.status][0]} label={PROJECT_STATUS[p.status][1]} />
            {p.status_reason && <span className="text-muted-foreground">{p.status_reason}</span>}{p.completion_pct != null && <span>{tr("projects:transactions.progress", { pct: p.completion_pct })}</span>}</div>
          <div className={`grid grid-cols-2 ${cards.length > 6 ? "lg:grid-cols-7" : "lg:grid-cols-6"} gap-3`} data-testid="project-figures">
            {cards.map((c) => (
              <div key={c.key} className="bg-card border border-border rounded-lg p-3" data-testid={c.testId}><div className="text-[10px] uppercase tracking-wider text-muted-foreground">{c.label}</div>
                <div className={`text-lg font-semibold ${c.signed && c.value < 0 ? "text-destructive" : ""}`}>{fmt(c.value)}</div></div>
            ))}
          </div>
          <Budget p={p} />
          <SectionBudgets p={p} />
          <section className="bg-card border border-border rounded-lg" aria-label={tr("projects:transactions.ledger_aria")}>
            <div className="p-3 border-b border-border flex flex-wrap items-end gap-2 justify-between">
              <h3 className="text-sm font-semibold">{tr("projects:transactions.ledger_title")}</h3>
              <div className="flex flex-wrap items-end gap-2" data-testid="project-ledger-period">
                <div className="space-y-1"><label htmlFor="pj-ledger-from" className="text-[11px] text-muted-foreground">{tr("projects:transactions.period_from")}</label>
                  <Input id="pj-ledger-from" type="date" className="h-8 w-36 text-xs max-w-full" value={period.from} max={period.to || undefined} onChange={(e) => setPeriod({ ...period, from: e.target.value })} /></div>
                <div className="space-y-1"><label htmlFor="pj-ledger-to" className="text-[11px] text-muted-foreground">{tr("projects:transactions.period_to")}</label>
                  <Input id="pj-ledger-to" type="date" className="h-8 w-36 text-xs max-w-full" value={period.to} min={period.from || undefined} onChange={(e) => setPeriod({ ...period, to: e.target.value })} /></div>
                {filtered && <Button size="sm" variant="ghost" className="h-8 text-xs" onClick={() => setPeriod({ from: "", to: "" })}>{tr("projects:transactions.period_reset")}</Button>}
              </div>
            </div>
            {ledger.error && <p className="p-3 text-xs text-destructive" role="alert">{(ledger.error as Error).message}</p>}
            {ledger.isLoading ? <div className="flex justify-center py-8"><Loader2 className="w-4 h-4 animate-spin" /></div> : (
              <LedgerList<LedgerLine> id="project-ledger" inCard rows={rows} scope={`${p.id}|${period.from}|${period.to}`} rowKey={(r) => r.key} testId="project-ledger" rowTestId="project-ledger-row"
                label={tr("projects:transactions.ledger_aria")} empty={filtered ? tr("projects:transactions.no_entry_period") : tr("projects:transactions.no_entry")}
                tools={(shown) => canExport && exportButtons(shown)}
                columns={[
                  { key: "piece", label: tr("projects:shared.piece"), kind: "primary", cellClassName: "tabular-nums", text: (r) => r.piece,
                    cell: (r) => <>{r.entryId ? <Link className="text-primary underline" to={`/journal/transactions?entry=${r.entryId}`} data-testid="project-ledger-entry-link">{r.piece}</Link> : r.piece}{r.etat && <span className="ml-1 rounded bg-muted px-1 text-xs text-muted-foreground" data-testid="project-ledger-pending">{r.etat}</span>}</> },
                  day("date", tr("projects:shared.date"), (r) => r.date),
                  text("origin", tr("projects:shared.origin"), (r) => r.origine, { filter: "values" }),
                  text("account", tr("projects:shared.account"), (r) => `${r.compte} ${r.intitule}`),
                  text("label", tr("projects:shared.label"), (r) => r.libelle, { wide: true, cellClassName: "break-words" }),
                  amount("expense", tr("projects:shared.expense"), (r) => r.charge, true),
                  amount("revenue", tr("projects:shared.revenue"), (r) => r.produit, true),
                  amount("other", tr("projects:transactions.other_account"), (r) => r.autre, true),
                ]} />
            )}
          </section>
        </>
      )}
      </>)}
      </TabsContent>
      </Tabs>
    </PageShell>
  );
}
