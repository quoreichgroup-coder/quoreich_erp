import { PageHeader } from "@/components/PageHeader";
import { Table } from "@/components/ui/table";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { StatusBadge } from "@/components/StatusBadge";
import { ExportButtons } from "@/components/ExportButtons";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Loader2 } from "lucide-react";
import { useExpenseReports } from "@/hooks/use-expenses";
import { EXPENSE_STATUS } from "@/lib/expenses";
import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";
import { formatDateTime, formatNumber } from "@/lib/locale-format";
import { ExpenseCancellationsJournal, ExpenseCloseControl, ExpenseLedgerReconciliation } from "@/components/ExpenseLedgerPanels";

/*
 * Notes de frais → Contrôle : approbations en retard sur leur délai cible, notes approuvées non encore
 * comptabilisées, comptabilisées non remboursées, rejets et annulations motivés, journal des décisions.
 */
const fmt = (n: number) => formatNumber(n, { maximumFractionDigits: 0 });
const hours = (d: string) => Math.max(0, Math.round((Date.now() - new Date(d).getTime()) / 3600000));
const days = (d: string | null) => (d ? Math.max(0, Math.round((Date.now() - new Date(d).getTime()) / 86400000)) : 0);

export default function ExpenseControl() {
  useTranslation("expenses");
  const { data: reports = [], isLoading } = useExpenseReports();
  const who = (r: (typeof reports)[number]) => (r.employee ? `${r.employee.first_name} ${r.employee.last_name}` : "—");
  const late = reports.filter((r) => r.status === "submitted").map((r) => ({ r, a: r.approvals.find((x) => x.status === "pending")! }))
    .filter(({ a }) => a && a.sla_hours != null && hours(a.created_at) > a.sla_hours);
  const notPosted = reports.filter((r) => r.status === "approved");
  const notPaid = reports.filter((r) => r.status === "posted");
  const decisions = reports.flatMap((r) => r.approvals.filter((a) => a.decided_at).map((a) => ({ r, a }))).sort((x, y) => (y.a.decided_at! > x.a.decided_at! ? 1 : -1));
  const motives = reports.filter((r) => r.rejection_reason || r.cancel_reason);
  const block = (title: string, testId: string, body: React.ReactNode) => (
    <Card className="border-border" data-testid={testId}><CardHeader className="p-4 pb-2"><CardTitle className="text-sm">{title}</CardTitle></CardHeader><CardContent className="p-0">{body}</CardContent></Card>
  );
  const simple = (list: typeof reports, since: (r: (typeof reports)[number]) => string | null, sinceLabel: string) => (
    <Table aria-label={tr("expenses:control.pending_aria")} className="w-full text-xs min-w-[28rem]"><thead><tr className="bg-muted/30 text-muted-foreground"><th className="px-3 py-2 text-left">{tr("expenses:shared.note")}</th><th className="text-left">{tr("expenses:shared.employee")}</th><th className="text-right">{tr("expenses:shared.ttc")}</th><th className="text-right pr-3">{sinceLabel}</th></tr></thead>
      <tbody>{list.length === 0 ? <tr><td colSpan={4} className="p-4 text-center text-muted-foreground">{tr("expenses:control.nothing")}</td></tr>
        : list.map((r) => <tr key={r.id} className="border-t border-border/50"><td className="px-3 py-1.5 font-mono">{r.report_number}</td><td>{who(r)}</td><td className="text-right tabular-nums">{fmt(r.total)}</td><td className="text-right tabular-nums pr-3">{tr("expenses:control.days_short", { n: days(since(r)) })}</td></tr>)}</tbody></Table>
  );
  return (
    <PageShell>
      <Breadcrumb items={[{ label: tr("expenses:shared.purchases") }, { label: tr("expenses:shared.module"), href: "/expenses" }, { label: tr("expenses:control.breadcrumb") }]} />
      <GuidanceBanner title={tr("expenses:control.guidance_title")} description={tr("expenses:control.guidance_desc")} />
      <PageHeader title={<span className="inline-flex flex-wrap items-center gap-2">{tr("expenses:control.title")}</span>} />
      {isLoading ? <div className="flex justify-center py-12"><Loader2 className="w-5 h-5 animate-spin" /></div> : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="lg:col-span-2"><ExpenseLedgerReconciliation /></div>
          <div className="lg:col-span-2"><ExpenseCloseControl /></div>
          {block(tr("expenses:control.late_title"), "expense-late-approvals", (
            <Table aria-label={tr("expenses:control.late_aria")} className="w-full text-xs min-w-[28rem]"><thead><tr className="bg-muted/30 text-muted-foreground"><th className="px-3 py-2 text-left">{tr("expenses:shared.note")}</th><th className="text-left">{tr("expenses:shared.level")}</th><th className="text-right">{tr("expenses:control.waiting")}</th><th className="text-right pr-3">{tr("expenses:control.target")}</th></tr></thead>
              <tbody>{late.length === 0 ? <tr><td colSpan={4} className="p-4 text-center text-muted-foreground">{tr("expenses:control.no_delay")}</td></tr>
                : late.map(({ r, a }) => <tr key={r.id} className="border-t border-border/50"><td className="px-3 py-1.5 font-mono">{r.report_number}</td><td>{a.level_label}</td><td className="text-right tabular-nums text-destructive">{tr("expenses:control.hours_short", { n: hours(a.created_at) })}</td><td className="text-right tabular-nums pr-3">{tr("expenses:control.hours_short", { n: a.sla_hours })}</td></tr>)}</tbody></Table>
          ))}
          {block(tr("expenses:control.not_posted_title"), "expense-not-posted", simple(notPosted, (r) => r.approved_at, tr("expenses:control.since")))}
          {block(tr("expenses:control.not_paid_title"), "expense-not-paid", simple(notPaid, (r) => r.posted_at, tr("expenses:control.since")))}
          {block(tr("expenses:control.motives_title"), "expense-motives", (
            <Table aria-label={tr("expenses:control.motives_aria")} className="w-full text-xs"><thead><tr className="bg-muted/30 text-muted-foreground"><th className="px-3 py-2 text-left">{tr("expenses:shared.note")}</th><th className="text-left">{tr("expenses:shared.status")}</th><th className="text-left pr-3">{tr("expenses:control.reason")}</th></tr></thead>
              <tbody>{motives.length === 0 ? <tr><td colSpan={3} className="p-4 text-center text-muted-foreground">{tr("expenses:control.none")}</td></tr>
                : motives.map((r) => <tr key={r.id} className="border-t border-border/50"><td className="px-3 py-1.5 font-mono">{r.report_number}</td>
                  <td><StatusBadge status={EXPENSE_STATUS[r.status][0]} label={EXPENSE_STATUS[r.status][1]} /></td><td className="pr-3">{r.cancel_reason ?? r.rejection_reason}</td></tr>)}</tbody></Table>
          ))}
          <div className="lg:col-span-2">{block(tr("expenses:control.decisions_title"), "expense-decisions", (
            <>
              <div className="p-2 flex justify-end flex-wrap"><ExportButtons label={tr("expenses:control.export_journal")} rows={decisions.map(({ r, a }) => ({ date: formatDateTime(a.decided_at, undefined, undefined, true), note: r.report_number,
                niveau: a.level_label, decision: a.status === "approved" ? tr("expenses:shared.approved_m") : tr("expenses:shared.rejected_m"), commentaire: a.comment ?? "" }))}
                columns={[{ key: "date", header: tr("expenses:shared.date") }, { key: "note", header: tr("expenses:shared.note") }, { key: "niveau", header: tr("expenses:shared.level") }, { key: "decision", header: tr("expenses:control.decision") }, { key: "commentaire", header: tr("expenses:shared.comment") }]}
                filename="decisions-notes-de-frais" /></div>
              <Table aria-label={tr("expenses:control.decisions_aria")} className="w-full text-xs min-w-[28rem]"><thead><tr className="bg-muted/30 text-muted-foreground"><th className="px-3 py-2 text-left">{tr("expenses:shared.date")}</th><th className="text-left">{tr("expenses:shared.note")}</th><th className="text-left">{tr("expenses:shared.level")}</th><th className="text-left">{tr("expenses:control.decision")}</th><th className="text-left pr-3">{tr("expenses:shared.comment")}</th></tr></thead>
                <tbody>{decisions.length === 0 ? <tr><td colSpan={5} className="p-4 text-center text-muted-foreground">{tr("expenses:control.no_decision")}</td></tr>
                  : decisions.map(({ r, a }) => <tr key={a.id} className="border-t border-border/50"><td className="px-3 py-1.5">{formatDateTime(a.decided_at, undefined, undefined, true)}</td><td className="font-mono">{r.report_number}</td>
                    <td>{a.level_label}</td><td>{a.status === "approved" ? tr("expenses:shared.approved_m") : tr("expenses:shared.rejected_m")}</td><td className="pr-3">{a.comment}</td></tr>)}</tbody></Table>
            </>
          ))}</div>
          <div className="lg:col-span-2"><ExpenseCancellationsJournal /></div>
        </div>
      )}
    </PageShell>
  );
}
