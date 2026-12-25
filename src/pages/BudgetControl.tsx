import { Table } from "@/components/ui/table";
import { PageHeader } from "@/components/PageHeader";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";
import { formatDate, formatNumber } from "@/lib/locale-format";
import { Link } from "react-router-dom";
import { Loader2 } from "lucide-react";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { ExportButtons } from "@/components/ExportButtons";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { budgetSituationClosed, useBudgetAlertDocuments, useBudgetControlSettings, useBudgetList, useBudgetRevisionsOfYear, useBudgetStatus, type BudgetOverrideDocType } from "@/hooks/use-budget-control";
import { budgetAlerts } from "@/lib/budget-forecast";
import { cn } from "@/lib/utils";
import { useMyAccess } from "@/hooks/use-my-access";

/*
 * Contrôle budgétaire (V77) : lignes en dépassement ou au seuil d'alerte paramétré, pièces d'achat passées
 * en dépassement (avertissement ou dérogation motivée), révisions de l'exercice. Tout vient de la base.
 */
const fmt = (n: number) => formatNumber(Number(n || 0), { maximumFractionDigits: 0 });
// Libellés traduits à la lecture (langue courante).
const MODE: Record<string, string> = lazyValue<Record<string, string>>(() => ({ off: tr("budget:control.mode_off"), warn: tr("budget:control.mode_warn"), block: tr("budget:control.mode_block") }));
const DOC_STATUS: Record<string, string> = lazyValue<Record<string, string>>(() => ({
  draft: tr("budget:status.draft"), pending_approval: tr("budget:control.doc_pending_approval"), approved: tr("budget:control.doc_approved"), rejected: tr("budget:control.doc_rejected"),
  cancelled: tr("budget:control.doc_cancelled"), converted: tr("budget:control.doc_converted"), ordered: tr("budget:control.doc_ordered"),
  partially_received: tr("budget:control.doc_partially_received"), received: tr("budget:control.doc_received"),
  // Factures fournisseurs et notes de frais (V476).
  submitted: tr("budget:control.doc_submitted"), pending: tr("budget:control.doc_pending_approval"), posted: tr("budget:control.doc_posted"), paid: tr("budget:control.doc_paid"),
}));
/** Nature de la pièce passée en dépassement. */
const DOC_KIND: Record<BudgetOverrideDocType, string> = lazyValue<Record<BudgetOverrideDocType, string>>(() => ({
  PR: tr("budget:control.kind_pr"), PO: tr("budget:control.kind_po"), AP: tr("budget:control.kind_ap"), NDF: tr("budget:control.kind_ndf") }));
const periodLabel = (p: string) => (p.length === 4 ? tr("budget:shared.year_period", { year: p }) : `${p.slice(5, 7)}/${p.slice(0, 4)}`);

function Kpi({ id, label, value, tone }: { id: string; label: string; value: string; tone?: string }) {
  return (
    <div className="card-elevated p-3" data-testid={`budget-control-kpi-${id}`}>
      <p className="text-[11px] text-muted-foreground">{label}</p>
      <p className={cn("text-lg font-semibold tabular-nums", tone)}>{value}</p>
    </div>
  );
}

export default function BudgetControl() {
  useTranslation("budget");
  const [year, setYear] = useState(String(new Date().getFullYear()));
  const validYear = /^\d{4}$/.test(year);
  const status = useBudgetStatus(validYear ? year : "");
  const docs = useBudgetAlertDocuments(year);
  const revisions = useBudgetRevisionsOfYear(year);
  const { data: settings } = useBudgetControlSettings();
  const threshold = settings?.alert_threshold_pct ?? 90;
  const alerts = useMemo(() => budgetAlerts(status.data ?? [], threshold), [status.data, threshold]);
  const over = alerts.filter((a) => a.level === "over").length;
  const overridden = (docs.data ?? []).filter((d) => d.overrideReason).length;
  const canExport = (useMyAccess().data?.permissions ?? []).includes("budget.export");
  const REV_STATUS: Record<string, string> = { pending: tr("budget:control.rev_pending"), applied: tr("budget:control.rev_applied"), rejected: tr("budget:control.rev_rejected") };
  const { data: budgets = [] } = useBudgetList();
  const closed = (status.data ?? []).length > 0 && budgetSituationClosed(budgets, year);

  return (
    <PageShell>
      <Breadcrumb items={[{ label: tr("budget:shared.finance") }, { label: tr("budget:shared.module"), href: "/budget" }, { label: tr("budget:control.breadcrumb") }]} />
      <GuidanceBanner title={tr("budget:control.title")}
        description={tr("budget:control.guidance_desc")} />
      <div className="flex flex-wrap items-end justify-between gap-3 mb-4">
        <div>
          <PageHeader title={<span className="inline-flex flex-wrap items-center gap-2">{tr("budget:control.title")} {validYear ? year : ""}</span>} />
          <p className="text-xs text-muted-foreground" data-testid="budget-control-mode">
            {tr("budget:control.mode_line", { mode: MODE[settings?.control_mode ?? "off"], level: settings?.control_level === "month" ? tr("budget:control.level_month") : tr("budget:control.level_year"),
              precommit: settings?.precommit_requisitions === false ? tr("budget:control.no_precommit") : tr("budget:control.with_precommit"),
              analytic: settings?.analytic_control === false ? tr("budget:control.no_analytic") : "", threshold })}{" "}
            <Link className="text-primary underline" to="/budget/settings">{tr("budget:shared.settings")}</Link>
          </p>
        </div>
        <div className="space-y-1"><Label className="text-xs" htmlFor="bc-year">{tr("budget:shared.fiscal_year")}</Label>
          <Input id="bc-year" className="h-8 w-24 text-xs max-w-full" maxLength={4} value={year} onChange={(e) => setYear(e.target.value.trim())} /></div>
      </div>
      {closed && <p className="text-xs text-muted-foreground mb-3" role="status" data-testid="budget-closed-notice">{tr("budget:shared.closed_notice")}</p>}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
        <Kpi id="over" label={tr("budget:control.kpi_over")} value={String(over)} tone={over > 0 ? "text-destructive" : undefined} />
        <Kpi id="threshold" label={tr("budget:control.kpi_threshold", { threshold })} value={String(alerts.length - over)} tone={alerts.length - over > 0 ? "text-warning" : undefined} />
        <Kpi id="documents" label={tr("budget:control.kpi_documents")} value={String(docs.data?.length ?? 0)} />
        <Kpi id="overrides" label={tr("budget:control.kpi_overrides")} value={String(overridden)} />
      </div>

      <Card className="border-border mb-4">
        <CardHeader className="p-4 pb-2 flex flex-row items-center justify-between gap-2 flex-wrap">
          <CardTitle className="text-sm">{tr("budget:control.alert_lines")}</CardTitle>
          {canExport && <ExportButtons label={tr("budget:reporting.export")} filename={`alertes-budgetaires-${year}`} sheetName={tr("budget:control.alerts_sheet")}
            rows={alerts.map((a) => ({ compte: a.row.account_code, intitule: a.row.account_name, section: a.row.analytic_code ? `${a.row.analytic_code} ${a.row.analytic_name}` : tr("budget:shared.all_sections"),
              periode: periodLabel(a.row.period), budget: a.row.planned, consomme: a.row.precommitted + a.row.committed + a.row.actual, disponible: a.row.available,
              taux: a.pct ?? "", alerte: a.level === "over" ? tr("budget:control.over") : tr("budget:control.threshold_reached") }))}
            columns={[{ key: "compte", header: tr("budget:shared.account"), width: 12 }, { key: "intitule", header: tr("budget:shared.name"), width: 34 }, { key: "section", header: tr("budget:shared.section"), width: 22 },
              { key: "periode", header: tr("budget:shared.period"), width: 14 }, { key: "budget", header: tr("budget:shared.budget"), width: 15 }, { key: "consomme", header: tr("budget:tx.consumed"), width: 15 },
              { key: "disponible", header: tr("budget:shared.available"), width: 15 }, { key: "taux", header: tr("budget:reporting.rate_pct"), width: 10 }, { key: "alerte", header: tr("budget:control.alert"), width: 16 }]} />}
        </CardHeader>
        <CardContent className="p-0 overflow-x-auto">
          {status.error && <p className="text-xs text-destructive p-3" role="alert">{(status.error as Error).message}</p>}
          {status.isPending && validYear ? <Loader2 className="w-4 h-4 animate-spin m-3" /> : (
            <Table aria-label={tr("budget:control.alerts_aria")} className="w-full text-xs min-w-[56rem]" data-testid="budget-alerts">
              <thead><tr className="bg-muted/30 text-muted-foreground"><th className="text-left p-2">{tr("budget:shared.account")}</th><th className="text-left">{tr("budget:shared.section")}</th><th className="text-left">{tr("budget:shared.period")}</th>
                <th className="text-right">{tr("budget:shared.budget")}</th><th className="text-right">{tr("budget:shared.precommitted")}</th><th className="text-right">{tr("budget:shared.committed")}</th><th className="text-right">{tr("budget:shared.actual")}</th>
                <th className="text-right">{tr("budget:shared.available")}</th><th className="text-right">{tr("budget:control.rate")}</th><th className="text-left pl-3 pr-2">{tr("budget:control.alert")}</th></tr></thead>
              <tbody>
                {alerts.length === 0 && <tr><td colSpan={10} className="p-4 text-center text-muted-foreground">
                  {(status.data ?? []).length === 0 ? tr("budget:shared.no_control_budget", { year }) : tr("budget:control.no_alert", { threshold })}</td></tr>}
                {alerts.map(({ row: r, pct, level }) => (
                  <tr key={r.line_id} data-testid="budget-alert-row" className="border-t border-border/50">
                    <td className="p-2"><span className="font-mono">{r.account_code}</span> {r.account_name}</td><td>{r.analytic_code ? `${r.analytic_code} ${r.analytic_name}` : tr("budget:shared.all_sections")}</td>
                    <td>{periodLabel(r.period)}</td><td className="text-right tabular-nums">{fmt(r.planned)}</td><td className="text-right tabular-nums">{fmt(r.precommitted)}</td>
                    <td className="text-right tabular-nums">{fmt(r.committed)}</td><td className="text-right tabular-nums">{fmt(r.actual)}</td>
                    <td className={cn("text-right tabular-nums font-medium", r.available < 0 && "text-destructive")}>{fmt(r.available)}</td>
                    <td className="text-right tabular-nums">{pct == null ? "—" : tr("budget:shared.pct", { n: formatNumber(pct, { maximumFractionDigits: 3 }) })}</td>
                    <td className={cn("pl-3 pr-2 whitespace-nowrap", level === "over" ? "text-destructive" : "text-warning")}>{level === "over" ? tr("budget:control.over") : tr("budget:control.threshold_reached")}</td>
                  </tr>))}
              </tbody>
            </Table>)}
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <Card className="border-border">
          <CardHeader className="p-4 pb-2"><CardTitle className="text-sm">{tr("budget:control.kpi_documents")}</CardTitle></CardHeader>
          <CardContent className="p-0 overflow-x-auto">
            {docs.error && <p className="text-xs text-destructive p-3" role="alert">{(docs.error as Error).message}</p>}
            <Table aria-label={tr("budget:control.documents_aria")} className="w-full text-xs min-w-[28rem]" data-testid="budget-alert-documents">
              <thead><tr className="bg-muted/30 text-muted-foreground"><th className="text-left p-2">{tr("budget:control.document")}</th><th className="text-left">{tr("budget:shared.date")}</th><th className="text-right">{tr("budget:shared.amount")}</th>
                <th className="text-left pl-3">{tr("budget:shared.state")}</th><th className="text-left pr-2">{tr("budget:control.override")}</th></tr></thead>
              <tbody>
                {(docs.data ?? []).length === 0 && <tr><td colSpan={5} className="p-4 text-center text-muted-foreground">{tr("budget:control.no_document")}</td></tr>}
                {(docs.data ?? []).map((d) => (
                  <tr key={`${d.docType}-${d.id}`} data-testid="budget-alert-document" data-doc-type={d.docType} className="border-t border-border/50 align-top" title={d.warning}>
                    <td className="p-2">{DOC_KIND[d.docType]} <span className="font-mono">{d.number}</span>
                      <p className="text-[10px] text-muted-foreground">{d.warning}</p></td>
                    <td>{formatDate(d.date)}</td><td className="text-right tabular-nums">{fmt(d.amount)}</td>
                    <td className="pl-3">{DOC_STATUS[d.status] ?? d.status}</td>
                    <td className="pr-2">{d.overrideReason ? tr("budget:control.override_quote", { reason: d.overrideReason }) : tr("budget:control.warn_mode")}</td>
                  </tr>))}
              </tbody>
            </Table>
          </CardContent>
        </Card>

        <Card className="border-border">
          <CardHeader className="p-4 pb-2"><CardTitle className="text-sm">{tr("budget:control.revisions")}</CardTitle></CardHeader>
          <CardContent className="p-0 overflow-x-auto">
            {revisions.error && <p className="text-xs text-destructive p-3" role="alert">{(revisions.error as Error).message}</p>}
            <Table aria-label={tr("budget:control.revisions_aria")} className="w-full text-xs min-w-[40rem]" data-testid="budget-revisions">
              <thead><tr className="bg-muted/30 text-muted-foreground"><th className="text-left p-2">{tr("budget:shared.date")}</th><th className="text-left">{tr("budget:control.line")}</th><th className="text-right">{tr("budget:control.before")}</th>
                <th className="text-right">{tr("budget:control.after")}</th><th className="text-left pl-3">{tr("budget:shared.state")}</th><th className="text-left pl-3 pr-2">{tr("budget:shared.reason")}</th></tr></thead>
              <tbody>
                {(revisions.data ?? []).length === 0 && <tr><td colSpan={6} className="p-4 text-center text-muted-foreground">{tr("budget:control.no_revision")}</td></tr>}
                {(revisions.data ?? []).map((r) => (
                  <tr key={r.id} data-testid="budget-revision-row" className="border-t border-border/50">
                    <td className="p-2 whitespace-nowrap">{formatDate(r.created_at)}</td>
                    <td>{r.account}{r.section ? ` · ${r.section}` : ""} · {periodLabel(r.period)}</td>
                    <td className="text-right tabular-nums">{fmt(r.old_amount)}</td><td className="text-right tabular-nums">{fmt(r.new_amount)}</td>
                    <td className={cn("pl-3 whitespace-nowrap", r.status === "pending" && "text-warning", r.status === "rejected" && "text-destructive")}>{REV_STATUS[r.status] ?? r.status}</td>
                    <td className="pl-3 pr-2">{r.reason}{r.decision_comment ? tr("budget:control.decision", { comment: r.decision_comment }) : ""}</td>
                  </tr>))}
              </tbody>
            </Table>
          </CardContent>
        </Card>
      </div>
    </PageShell>
  );
}
