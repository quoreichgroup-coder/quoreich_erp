import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader2 } from "lucide-react";
import { tr } from "@/i18n";
import { formatDate, formatNumber, localIsoDate } from "@/lib/locale-format";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table } from "@/components/ui/table";
import { StatusBadge } from "@/components/StatusBadge";
import { ExportButtons } from "@/components/ExportButtons";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useMyAccess } from "@/hooks/use-my-access";
import {
  useExpenseCancellations, useExpenseCloseIssues, useExpenseLedgerReconciliation, useExpenseSettings, useSaveExpenseSettings,
  type ExpenseCloseIssue, type ExpenseSettingsRow,
} from "@/hooks/use-expenses";

/*
 * Notes de frais et grand livre (V470, V471) : dialogue d'annulation avec motif et date, concordance avec les
 * comptes, contrôle avant la clôture, journal des annulations, réglages. Chaque nombre vient de la base.
 */
const fmt = (n: number) => formatNumber(n, { maximumFractionDigits: 2 });

/** Motif (obligatoire) et date d'une annulation : la base contre-passe l'écriture à cette date. */
export function ExpenseCancelDialog({ title, description, pending, onConfirm, onClose }: {
  title: string; description: string; pending: boolean; onConfirm: (v: { reason: string; date: string }) => void; onClose: () => void;
}) {
  useTranslation("expenses");
  const [reason, setReason] = useState("");
  const [date, setDate] = useState(localIsoDate());
  const ok = reason.trim().length >= 3 && Boolean(date);
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-md" data-testid="expense-cancel-dialog">
        <DialogHeader>
          <DialogTitle className="text-sm">{title}</DialogTitle>
          <DialogDescription className="text-xs">{description}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1"><label htmlFor="exp-cancel-reason" className="text-xs font-medium">{tr("expenses:ledger.cancel_reason")}</label>
            <Input id="exp-cancel-reason" className="h-8 text-xs" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} /></div>
          <div className="space-y-1"><label htmlFor="exp-cancel-date" className="text-xs font-medium">{tr("expenses:ledger.cancel_date")}</label>
            <Input id="exp-cancel-date" type="date" className="h-8 text-xs w-40 max-w-full" value={date} onChange={(e) => setDate(e.target.value)} />
            <p className="text-[11px] text-muted-foreground">{tr("expenses:ledger.cancel_date_hint")}</p></div>
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={onClose}>{tr("expenses:ledger.cancel_close")}</Button>
          <Button size="sm" variant="destructive" disabled={!ok || pending} onClick={() => onConfirm({ reason: reason.trim(), date })}>{tr("expenses:ledger.cancel_confirm")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const block = (title: string, testId: string, body: React.ReactNode, aside?: React.ReactNode) => (
  <Card className="border-border" data-testid={testId}>
    <CardHeader className="p-4 pb-2 flex flex-row flex-wrap items-end justify-between gap-2"><CardTitle className="text-sm">{title}</CardTitle>{aside}</CardHeader>
    <CardContent className="p-0">{body}</CardContent>
  </Card>
);

const RECON_STATUS = { pass: "success", pending: "info", warning: "warning" } as const;

/** Notes non remboursées et avances ouvertes face à leurs comptes, à la date choisie. */
export function ExpenseLedgerReconciliation() {
  useTranslation("expenses");
  const [asOf, setAsOf] = useState(localIsoDate());
  const { data: rows = [], isLoading, error } = useExpenseLedgerReconciliation(asOf);
  return block(tr("expenses:ledger.recon_title"), "expense-ledger-reconciliation", (
    <>
      {error && <p className="px-4 py-2 text-xs text-destructive" role="alert">{(error as Error).message}</p>}
      {isLoading ? <div className="flex justify-center py-6"><Loader2 className="w-4 h-4 animate-spin" /></div> : (
        <div className="overflow-x-auto">
          <Table aria-label={tr("expenses:ledger.recon_title")} className="w-full text-xs min-w-[40rem]">
            <thead><tr className="bg-muted/30 text-muted-foreground"><th className="px-3 py-2 text-left">{tr("expenses:ledger.recon_line")}</th>
              <th className="text-right">{tr("expenses:ledger.recon_documents")}</th><th className="text-right">{tr("expenses:ledger.recon_ledger")}</th>
              <th className="text-right">{tr("expenses:ledger.recon_difference")}</th><th className="text-left pl-3 pr-3">{tr("expenses:ledger.recon_state")}</th></tr></thead>
            <tbody>
              {rows.length === 0 && <tr><td colSpan={5} className="p-4 text-center text-muted-foreground">{tr("expenses:ledger.recon_empty")}</td></tr>}
              {rows.map((r) => (
                <tr key={r.area} className="border-t border-border/50 align-top" data-testid={`expense-recon-${r.area}`}>
                  <td className="px-3 py-1.5"><div>{r.label}</div><div className="text-[11px] text-muted-foreground">{r.detail}</div></td>
                  <td className="text-right tabular-nums">{fmt(r.subledger)}</td><td className="text-right tabular-nums">{fmt(r.ledger)}</td>
                  <td className="text-right tabular-nums font-medium" data-testid={`expense-recon-diff-${r.area}`}>{fmt(r.difference)}</td>
                  <td className="pl-3 pr-3"><StatusBadge status={RECON_STATUS[r.status] ?? "neutral"} label={tr(`expenses:ledger.recon_status_${r.status}`)} /></td>
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
      )}
    </>
  ), (
    <div className="space-y-1"><label htmlFor="exp-recon-date" className="text-[11px] text-muted-foreground">{tr("expenses:ledger.recon_as_of")}</label>
      <Input id="exp-recon-date" type="date" className="h-8 text-xs w-40 max-w-full" value={asOf} onChange={(e) => setAsOf(e.target.value)} /></div>
  ));
}

const issueLabel = (c: ExpenseCloseIssue["code"]) => tr(`expenses:ledger.close_${c.toLowerCase()}`);

/** Ce que la clôture du grand livre verra pour le mois choisi, et le niveau du contrôle. */
export function ExpenseCloseControl() {
  useTranslation("expenses");
  const [period, setPeriod] = useState(localIsoDate().slice(0, 7));
  const { data: rows = [], isLoading, error } = useExpenseCloseIssues(period);
  const control = rows[0]?.control;
  return block(tr("expenses:ledger.close_title"), "expense-close-control", (
    <>
      {error && <p className="px-4 py-2 text-xs text-destructive" role="alert">{(error as Error).message}</p>}
      {control && <p className="px-4 pb-2 text-[11px] text-muted-foreground" data-testid="expense-close-level">{tr(`expenses:ledger.close_level_${control}`)}</p>}
      {isLoading ? <div className="flex justify-center py-6"><Loader2 className="w-4 h-4 animate-spin" /></div> : (
        <Table aria-label={tr("expenses:ledger.close_title")} className="w-full text-xs">
          <thead><tr className="bg-muted/30 text-muted-foreground"><th className="px-3 py-2 text-left">{tr("expenses:ledger.close_check")}</th>
            <th className="text-right">{tr("expenses:ledger.close_count")}</th><th className="text-right">{tr("expenses:ledger.close_amount")}</th><th className="text-left pl-3 pr-3">{tr("expenses:ledger.close_detail")}</th></tr></thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={4} className="p-4 text-center text-muted-foreground">{tr("expenses:ledger.close_empty")}</td></tr>}
            {rows.map((r) => (
              <tr key={r.code} className="border-t border-border/50 align-top" data-testid={`expense-close-${r.code}`}>
                <td className="px-3 py-1.5">{issueLabel(r.code)}</td><td className="text-right tabular-nums">{r.issues}</td>
                <td className="text-right tabular-nums">{r.amount == null ? "—" : fmt(r.amount)}</td>
                <td className="pl-3 pr-3 text-muted-foreground">{r.detail ?? tr("expenses:ledger.close_nothing")}</td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </>
  ), (
    <div className="space-y-1"><label htmlFor="exp-close-period" className="text-[11px] text-muted-foreground">{tr("expenses:ledger.close_period")}</label>
      <Input id="exp-close-period" type="month" className="h-8 text-xs w-40 max-w-full" value={period} onChange={(e) => setPeriod(e.target.value)} /></div>
  ));
}

/** Journal des annulations : pièce annulée, pièce de contre-passation, motif. */
export function ExpenseCancellationsJournal() {
  useTranslation("expenses");
  const { data: rows = [], isLoading } = useExpenseCancellations();
  const doc = (c: (typeof rows)[number]) => c.report?.report_number ?? c.advance?.advance_number ?? "—";
  const exported = rows.map((c) => ({ date: formatDate(c.cancel_date), nature: tr(`expenses:ledger.kind_${c.kind}`), piece: doc(c), montant: c.amount,
    ecriture: c.original_entry?.piece_number ?? "", annulation: c.reversal_entry?.piece_number ?? "", motif: c.reason }));
  return block(tr("expenses:ledger.journal_title"), "expense-cancellations", (
    <>
      <div className="p-2 flex justify-end flex-wrap"><ExportButtons label={tr("expenses:ledger.journal_export")} rows={exported} filename="annulations-notes-de-frais"
        columns={[{ key: "date", header: tr("expenses:ledger.journal_date") }, { key: "nature", header: tr("expenses:ledger.journal_kind") }, { key: "piece", header: tr("expenses:ledger.journal_document") },
          { key: "montant", header: tr("expenses:ledger.journal_amount") }, { key: "ecriture", header: tr("expenses:ledger.journal_entry") },
          { key: "annulation", header: tr("expenses:ledger.journal_reversal") }, { key: "motif", header: tr("expenses:ledger.journal_reason") }]} /></div>
      {isLoading ? <div className="flex justify-center py-6"><Loader2 className="w-4 h-4 animate-spin" /></div> : (
        <div className="overflow-x-auto">
          <Table aria-label={tr("expenses:ledger.journal_title")} className="w-full text-xs min-w-[44rem]">
            <thead><tr className="bg-muted/30 text-muted-foreground"><th className="px-3 py-2 text-left">{tr("expenses:ledger.journal_date")}</th><th className="text-left">{tr("expenses:ledger.journal_kind")}</th>
              <th className="text-left">{tr("expenses:ledger.journal_document")}</th><th className="text-right">{tr("expenses:ledger.journal_amount")}</th>
              <th className="text-left pl-3">{tr("expenses:ledger.journal_entry")}</th><th className="text-left">{tr("expenses:ledger.journal_reversal")}</th><th className="text-left pr-3">{tr("expenses:ledger.journal_reason")}</th></tr></thead>
            <tbody>
              {rows.length === 0 && <tr><td colSpan={7} className="p-4 text-center text-muted-foreground">{tr("expenses:ledger.journal_empty")}</td></tr>}
              {rows.map((c) => (
                <tr key={c.id} className="border-t border-border/50" data-testid="expense-cancellation-row">
                  <td className="px-3 py-1.5">{formatDate(c.cancel_date)}</td><td>{tr(`expenses:ledger.kind_${c.kind}`)}</td><td className="font-mono">{doc(c)}</td>
                  <td className="text-right tabular-nums">{fmt(c.amount)}</td><td className="pl-3 font-mono">{c.original_entry?.piece_number ?? "—"}</td>
                  <td className="font-mono">{c.reversal_entry?.piece_number ?? "—"}</td><td className="pr-3">{c.reason}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
      )}
    </>
  ));
}

type LedgerForm = Pick<ExpenseSettingsRow, "cancel_second_person" | "beneficiary_separation" | "auto_lettering" | "reserve_gl_accounts" | "close_control"> & { tolerance: string; stale: string };

/** Réglages de la liaison avec le grand livre (droit « expenses.settings »). Un nombre vide désactive le contrôle. */
export function ExpenseLedgerSettings() {
  useTranslation("expenses");
  const q = useExpenseSettings();
  const save = useSaveExpenseSettings();
  const { data: access } = useMyAccess();
  const can = (access?.permissions ?? []).includes("expenses.settings");
  const [f, setF] = useState<LedgerForm | null>(null);
  useEffect(() => {
    if (q.data && !f) setF({ cancel_second_person: q.data.cancel_second_person, beneficiary_separation: q.data.beneficiary_separation, auto_lettering: q.data.auto_lettering, reserve_gl_accounts: q.data.reserve_gl_accounts,
      close_control: q.data.close_control, tolerance: q.data.posting_date_tolerance_days?.toString() ?? "", stale: q.data.stale_advance_days?.toString() ?? "" });
  }, [q.data, f]);
  if (!f) return <div className="p-6"><Loader2 className="w-4 h-4 animate-spin" /></div>;
  const int = (s: string) => (s.trim() === "" ? null : Math.max(0, Math.round(Number(s))));
  const toggle = (k: "cancel_second_person" | "beneficiary_separation" | "auto_lettering" | "reserve_gl_accounts", hint: string) => (
    <label className="flex items-start gap-2 text-xs min-h-11">
      <input type="checkbox" className="mt-0.5" disabled={!can} checked={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.checked })} />
      <span><span className="font-medium">{tr(`expenses:ledger.setting_${k}`)}</span><br /><span className="text-[11px] text-muted-foreground">{hint}</span></span>
    </label>
  );
  return (
    <section className="bg-card border border-border rounded-lg p-5 space-y-4 max-w-2xl" data-testid="expense-ledger-settings">
      <p className="text-xs text-muted-foreground">{tr("expenses:ledger.settings_intro")}</p>
      {toggle("cancel_second_person", tr("expenses:ledger.setting_cancel_second_person_hint"))}
      {toggle("beneficiary_separation", tr("expenses:ledger.setting_beneficiary_separation_hint"))}
      {toggle("auto_lettering", tr("expenses:ledger.setting_auto_lettering_hint"))}
      {toggle("reserve_gl_accounts", tr("expenses:ledger.setting_reserve_gl_accounts_hint"))}
      <div className="grid sm:grid-cols-3 gap-4">
        <div className="space-y-1"><label htmlFor="exp-tolerance" className="text-xs font-medium">{tr("expenses:ledger.setting_tolerance")}</label>
          <Input id="exp-tolerance" type="number" min={0} max={366} className="h-8 text-xs" disabled={!can} value={f.tolerance} placeholder={tr("expenses:ledger.setting_empty_off")}
            onChange={(e) => setF({ ...f, tolerance: e.target.value })} />
          <p className="text-[11px] text-muted-foreground">{tr("expenses:ledger.setting_tolerance_hint")}</p></div>
        <div className="space-y-1"><label htmlFor="exp-close-control" className="text-xs font-medium">{tr("expenses:ledger.setting_close_control")}</label>
          <select id="exp-close-control" className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs" disabled={!can} value={f.close_control}
            onChange={(e) => setF({ ...f, close_control: e.target.value as LedgerForm["close_control"] })}>
            {(["off", "info", "warning", "block"] as const).map((k) => <option key={k} value={k}>{tr(`expenses:ledger.close_option_${k}`)}</option>)}
          </select></div>
        <div className="space-y-1"><label htmlFor="exp-stale" className="text-xs font-medium">{tr("expenses:ledger.setting_stale")}</label>
          <Input id="exp-stale" type="number" min={1} max={3650} className="h-8 text-xs" disabled={!can} value={f.stale} placeholder={tr("expenses:ledger.setting_empty_off")}
            onChange={(e) => setF({ ...f, stale: e.target.value })} /></div>
      </div>
      {can ? <Button size="sm" disabled={save.isPending} onClick={() => save.mutate({ cancel_second_person: f.cancel_second_person, beneficiary_separation: f.beneficiary_separation, auto_lettering: f.auto_lettering,
        reserve_gl_accounts: f.reserve_gl_accounts, close_control: f.close_control, posting_date_tolerance_days: int(f.tolerance), stale_advance_days: int(f.stale) || null })}>{tr("expenses:ledger.settings_save")}</Button>
        : <p className="text-[11px] text-muted-foreground">{tr("expenses:ledger.settings_readonly")}</p>}
    </section>
  );
}
