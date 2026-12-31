import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { TreasuryAccountSelect } from "@/components/TreasuryAccountSelect";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { StatusBadge } from "@/components/StatusBadge";
import { useMyAccess } from "@/hooks/use-my-access";
import { formatNumber } from "@/lib/locale-format";
import {
  DEFAULT_PAYROLL_LEDGER_SETTINGS, PAYROLL_CLOSE_CONTROLS, usePayrollCloseIssues, usePayrollLedgerReconciliation, usePayrollLedgerSettings,
  useSavePayrollLedgerSettings, type PayrollCloseControl, type PayrollLedgerSettings,
  useCancelPayrollDeclarationPayment, usePayrollDeclarationDues, usePayrollDeclarationPayments, useRecordPayrollDeclarationPayment,
  type PayrollDeclarationKind,
} from "@/hooks/use-payroll-ledger";

const today = () => new Date().toISOString().slice(0, 10);
const selectClass = "h-8 rounded-md border border-input bg-background px-2 text-xs";

/** Paramètres RH → Paie : ce que la paie fait au grand livre, réglé par la société. */
export function PayrollLedgerSettingsCard() {
  const { t } = useTranslation("hr");
  const { data: access } = useMyAccess();
  const canEdit = (access?.permissions ?? []).includes("hr.payroll_settings");
  const settings = usePayrollLedgerSettings();
  const save = useSavePayrollLedgerSettings();
  const value = settings.data ?? DEFAULT_PAYROLL_LEDGER_SETTINGS;
  // Lecture en échec : la carte ne montre que des valeurs par défaut, on ne les enregistre pas par-dessus le réglage en place.
  const locked = !canEdit || !settings.data || save.isPending;
  const change = (patch: Partial<PayrollLedgerSettings>) => !locked && save.mutate(patch, {
    onSuccess: () => toast.success(t("payroll_ledger.settings_saved")),
    onError: (error: Error) => toast.error(error.message),
  });

  return (
    <Card data-testid="payroll-ledger-settings">
      <CardHeader className="py-2"><CardTitle className="text-xs">{t("payroll_ledger.settings_title")}</CardTitle></CardHeader>
      <CardContent className="space-y-3 text-xs">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Label htmlFor="payroll-close-control" className="text-xs">{t("payroll_ledger.close_control")}</Label>
            <select id="payroll-close-control" className={selectClass} value={value.close_control} disabled={locked}
              onChange={(e) => change({ close_control: e.target.value as PayrollCloseControl })}>
              {PAYROLL_CLOSE_CONTROLS.map((level) => <option key={level} value={level}>{t(`payroll_ledger.level_${level}`)}</option>)}
            </select>
          </div>
          <p className="text-muted-foreground">{t("payroll_ledger.settings_help")}</p>
        </div>
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Label htmlFor="payroll-entry-date" className="text-xs">{t("payroll_ledger.entry_date")}</Label>
            <select id="payroll-entry-date" className={selectClass} value={value.entry_date_mode} disabled={locked}
              onChange={(e) => change({ entry_date_mode: e.target.value as PayrollLedgerSettings["entry_date_mode"] })}>
              <option value="period_end">{t("payroll_ledger.entry_date_period_end")}</option>
              <option value="pay_date">{t("payroll_ledger.entry_date_pay_date")}</option>
            </select>
          </div>
          <p className="text-muted-foreground">{t("payroll_ledger.entry_date_help")}</p>
        </div>
        <label className="flex items-start gap-2">
          <input type="checkbox" className="mt-0.5" checked={value.payment_cancel_second_person} disabled={locked}
            onChange={(e) => change({ payment_cancel_second_person: e.target.checked })} />
          <span>{t("payroll_ledger.cancel_second_person")}</span>
        </label>
        <label className="flex items-start gap-2">
          <input type="checkbox" className="mt-0.5" checked={value.beneficiary_separation} disabled={locked}
            onChange={(e) => change({ beneficiary_separation: e.target.checked })} />
          <span>{t("payroll_ledger.beneficiary_separation")}</span>
        </label>
        <label className="flex items-start gap-2">
          <input type="checkbox" className="mt-0.5" checked={value.reserve_gl_accounts} disabled={locked}
            onChange={(e) => change({ reserve_gl_accounts: e.target.checked })} />
          <span>{t("payroll_ledger.reserve_accounts")}</span>
        </label>
        {settings.isError && <p className="text-destructive">{t("payroll_ledger.unavailable")}</p>}
        {!canEdit && <p className="text-muted-foreground">{t("payroll_ledger.right_needed")}</p>}
      </CardContent>
    </Card>
  );
}

/** RH → Contrôle : les comptes de paie face aux cycles, paiements et avances, à une date. */
/** Contrôle RH : ce qui manque à la paie d'une période avant sa clôture, tel que la clôture du grand livre le lit. */
export function PayrollCloseIssues({ period, periods, onPeriodChange }: { period: string; periods: string[]; onPeriodChange: (period: string) => void }) {
  const { t } = useTranslation("hr");
  const issues = usePayrollCloseIssues(period);
  const open = (issues.data ?? []).filter((issue) => issue.issues > 0);
  const control = issues.data?.[0]?.control;

  return (
    <Card data-testid="payroll-close-issues">
      <CardHeader className="py-2 flex flex-row items-center justify-between flex-wrap gap-2">
        <CardTitle className="text-xs">{t("payroll_ledger.close_issues_title")}</CardTitle>
        <div className="flex items-center gap-2">
          <Label htmlFor="payroll-close-period" className="text-xs">{t("payroll_ledger.close_issues_period")}</Label>
          <select id="payroll-close-period" className={selectClass} value={period} onChange={(e) => onPeriodChange(e.target.value)}>
            {periods.map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
        </div>
      </CardHeader>
      <CardContent className="space-y-1 text-xs">
        {issues.isPending ? <p className="py-2 text-center text-muted-foreground">{t("payroll_ledger.loading")}</p>
          : issues.isError ? <p className="py-2 text-center text-destructive">{t("payroll_ledger.unavailable")}</p>
          : open.length === 0 ? <p className="py-2 text-muted-foreground">{t("payroll_ledger.close_issues_none", { period })}</p>
          : open.map((issue) => (
            <div key={issue.code} data-testid={`payroll-close-issue-${issue.code}`} className="flex flex-wrap items-center gap-2 rounded border px-2 py-1.5">
              {/* Le net restant à payer se connaît, il ne bloque jamais la clôture. */}
              <StatusBadge status={issue.code === "UNPAID_NET" ? "info" : "warning"}
                label={t(`payroll_ledger.close_issue_${issue.code}`, { defaultValue: issue.code })} />
              <span className="text-muted-foreground">{issue.detail}</span>
            </div>
          ))}
        {control && <p className="pt-1 text-[11px] text-muted-foreground">{t("payroll_ledger.close_issues_control", { level: t(`payroll_ledger.level_${control}`) })}</p>}
      </CardContent>
    </Card>
  );
}

export function PayrollLedgerReconciliation() {
  const { t } = useTranslation("hr");
  const [asOf, setAsOf] = useState(today());
  const rows = usePayrollLedgerReconciliation(asOf);
  const amount = (value: number) => formatNumber(value, { maximumFractionDigits: 2 });

  return (
    <Card data-testid="payroll-ledger-reconciliation">
      <CardHeader className="py-2 flex flex-row items-center justify-between flex-wrap gap-2">
        <CardTitle className="text-xs">{t("payroll_ledger.reconciliation_title")}</CardTitle>
        <div className="flex items-center gap-2">
          <Label htmlFor="payroll-recon-date" className="text-xs">{t("payroll_ledger.as_of")}</Label>
          <Input id="payroll-recon-date" type="date" className="h-8 w-40 text-xs" value={asOf} onChange={(e) => setAsOf(e.target.value)} />
        </div>
      </CardHeader>
      <CardContent className="text-xs">
        {rows.isPending ? <p className="py-3 text-center text-muted-foreground">{t("payroll_ledger.loading")}</p>
          : rows.isError ? <p className="py-3 text-center text-destructive">{t("payroll_ledger.unavailable")}</p>
          : rows.data.length === 0 ? <p className="py-3 text-center text-muted-foreground">{t("payroll_ledger.empty")}</p>
          : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs" aria-label={t("payroll_ledger.reconciliation_title")}>
                <thead><tr className="border-b border-border bg-muted/30 text-muted-foreground">
                  <th className="px-2 py-2 text-left">{t("payroll_ledger.col_account")}</th>
                  <th className="px-2 text-right">{t("payroll_ledger.col_payroll")}</th>
                  <th className="px-2 text-right">{t("payroll_ledger.col_ledger")}</th>
                  <th className="px-2 text-right">{t("payroll_ledger.col_difference")}</th>
                  <th className="px-2 text-left">{t("payroll_ledger.col_status")}</th>
                  <th className="px-2 text-left">{t("payroll_ledger.col_detail")}</th>
                </tr></thead>
                <tbody>
                  {rows.data.map((row) => (
                    <tr key={row.area} data-testid={`payroll-recon-${row.area}`} className="border-b border-border/50 align-top">
                      <td className="px-2 py-2">{row.label}</td>
                      <td className="px-2 text-right tabular-nums">{amount(row.subledger)}</td>
                      <td className="px-2 text-right tabular-nums">{amount(row.ledger)}</td>
                      <td className={`px-2 text-right tabular-nums ${row.status === "warning" ? "text-destructive font-medium" : ""}`}>{amount(row.difference)}</td>
                      <td className="px-2">
                        <StatusBadge
                          status={row.status === "pass" ? "success" : row.status === "warning" ? "warning" : "info"}
                          label={t(`payroll_ledger.status_${row.status === "pass" || row.status === "warning" ? row.status : "info"}`)}
                        />
                      </td>
                      <td className="px-2 text-muted-foreground max-w-[26rem]">{row.detail}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
      </CardContent>
    </Card>
  );
}

/** RH → Rapports → Déclarations : régler la dette d'une période aux organismes sociaux ou à l'État (V458). */
export function PayrollDeclarationSettlement({ period, canPay }: { period: string; canPay: boolean }) {
  const { t } = useTranslation("hr");
  const dues = usePayrollDeclarationDues(period);
  const payments = usePayrollDeclarationPayments(period);
  const record = useRecordPayrollDeclarationPayment();
  const cancel = useCancelPayrollDeclarationPayment();
  const [kind, setKind] = useState<PayrollDeclarationKind>("social");
  const [amount, setAmount] = useState("");
  const [bank, setBank] = useState("");
  const [date, setDate] = useState(today());
  const [reference, setReference] = useState("");
  const [cancelling, setCancelling] = useState<{ id: string; reason: string } | null>(null);
  const money = (value: number) => formatNumber(Number(value), { maximumFractionDigits: 2 });
  const remaining = Number(dues.data?.find((d) => d.kind === kind)?.remaining ?? 0);
  const value = Number(amount.replace(",", "."));
  const ready = canPay && value > 0 && value <= remaining && !!bank && !!date && !record.isPending;
  const kindLabel = (k: string) => (k === "tax" ? t("payroll_ledger.declaration_tax") : t("payroll_ledger.declaration_social"));

  return (
    <section className="space-y-2 border-t border-border pt-3" data-testid="payroll-declaration-settlement">
      <h3 className="text-xs font-semibold">{t("payroll_ledger.declaration_title")}</h3>
      <p className="text-[11px] text-muted-foreground">{t("payroll_ledger.declaration_hint")}</p>
      {dues.isError ? <p className="text-xs text-destructive">{t("payroll_ledger.unavailable")}</p> : (
        <div className="overflow-x-auto">
          <table className="w-full text-xs" aria-label={t("payroll_ledger.declaration_title")}>
            <thead><tr className="border-b border-border bg-muted/30 text-muted-foreground">
              <th className="px-2 py-2 text-left">{t("payroll_ledger.declaration_kind")}</th>
              <th className="px-2 text-left">{t("payroll_ledger.col_account")}</th>
              <th className="px-2 text-right">{t("payroll_ledger.declaration_due")}</th>
              <th className="px-2 text-right">{t("payroll_ledger.declaration_paid")}</th>
              <th className="px-2 text-right">{t("payroll_ledger.declaration_remaining")}</th>
            </tr></thead>
            <tbody>{(dues.data ?? []).map((d) => (
              <tr key={d.kind} className="border-b border-border/60" data-testid={`declaration-due-${d.kind}`}>
                <td className="px-2 py-1.5">{kindLabel(d.kind)}</td>
                <td className="px-2 font-mono">{d.account_code ?? "—"}</td>
                <td className="px-2 text-right tabular-nums">{money(d.due)}</td>
                <td className="px-2 text-right tabular-nums">{money(d.paid)}</td>
                <td className="px-2 text-right tabular-nums font-medium">{money(d.remaining)}</td>
              </tr>))}</tbody>
          </table>
        </div>)}
      {canPay && (
        <div className="flex flex-wrap items-end gap-2">
          <div className="space-y-1"><Label htmlFor="declaration-kind" className="text-xs">{t("payroll_ledger.declaration_kind")}</Label>
            <select id="declaration-kind" className={selectClass} value={kind} onChange={(e) => { setKind(e.target.value as PayrollDeclarationKind); setAmount(""); }}>
              <option value="social">{t("payroll_ledger.declaration_social")}</option><option value="tax">{t("payroll_ledger.declaration_tax")}</option>
            </select></div>
          <div className="space-y-1"><Label htmlFor="declaration-amount" className="text-xs">{t("payroll_ledger.declaration_amount")}</Label>
            <Input id="declaration-amount" inputMode="decimal" className="h-8 w-32 text-xs" value={amount} placeholder={remaining > 0 ? String(remaining) : ""}
              onChange={(e) => setAmount(e.target.value)} /></div>
          {/* Le sélecteur porte son propre libellé « Compte de trésorerie ». */}
          <TreasuryAccountSelect id="declaration-treasury" method="bank_transfer" value={bank} onChange={setBank} />
          <div className="space-y-1"><Label htmlFor="declaration-date" className="text-xs">{t("payroll_ledger.declaration_date")}</Label>
            <Input id="declaration-date" type="date" className="h-8 w-36 text-xs" value={date} onChange={(e) => setDate(e.target.value)} /></div>
          <div className="space-y-1"><Label htmlFor="declaration-reference" className="text-xs">{t("payroll_ledger.declaration_reference")}</Label>
            <Input id="declaration-reference" className="h-8 w-40 text-xs" value={reference} onChange={(e) => setReference(e.target.value)} /></div>
          <Button size="sm" className="h-8 text-xs" disabled={!ready} data-testid="declaration-pay"
            onClick={() => record.mutate({ period, kind, amount: value, bankAccountId: bank, paymentDate: date, reference: reference.trim() }, {
              onSuccess: () => { setAmount(""); setReference(""); toast.success(t("payroll_ledger.declaration_paid_toast")); },
              onError: (error: Error) => toast.error(error.message),
            })}>{t("payroll_ledger.declaration_pay")}</Button>
          {value > remaining && <p className="w-full text-[11px] text-destructive">{t("payroll_ledger.declaration_over")}</p>}
        </div>)}
      {(payments.data ?? []).length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-xs" aria-label={t("payroll_ledger.declaration_payments")}>
            <thead><tr className="border-b border-border bg-muted/30 text-muted-foreground">
              <th className="px-2 py-2 text-left">{t("payroll_ledger.declaration_number")}</th>
              <th className="px-2 text-left">{t("payroll_ledger.declaration_kind")}</th>
              <th className="px-2 text-left">{t("payroll_ledger.declaration_date")}</th>
              <th className="px-2 text-left">{t("payroll_ledger.declaration_bank")}</th>
              <th className="px-2 text-right">{t("payroll_ledger.declaration_amount")}</th>
              <th className="px-2 text-left">{t("payroll_ledger.col_status")}</th>
            </tr></thead>
            <tbody>{(payments.data ?? []).map((p) => (
              <tr key={p.id} className="border-b border-border/60 align-top">
                <td className="px-2 py-1.5 font-mono"><Link className="text-primary underline-offset-2 hover:underline" to={`/journal/transactions?entry=${p.journal_entry_id}`}>{p.payment_number}</Link></td>
                <td className="px-2">{kindLabel(p.kind)}</td>
                <td className="px-2">{p.payment_date}</td>
                <td className="px-2">{p.bank_account_name ?? "—"}</td>
                <td className="px-2 text-right tabular-nums">{money(p.amount)}</td>
                <td className="px-2">{p.status === "cancelled"
                  ? <span className="text-muted-foreground">{t("payroll_ledger.declaration_cancelled")}{p.cancel_reason ? ` : ${p.cancel_reason}` : ""}</span>
                  : !canPay ? t("payroll_ledger.declaration_settled")
                  : cancelling?.id === p.id ? (
                    <span className="flex flex-wrap gap-1">
                      <Input aria-label={t("payroll_ledger.declaration_cancel_reason", { number: p.payment_number })} className="h-7 w-44 text-xs"
                        value={cancelling.reason} onChange={(e) => setCancelling({ id: p.id, reason: e.target.value })} />
                      <Button size="sm" variant="destructive" className="h-7 text-xs" disabled={cancelling.reason.trim().length < 3 || cancel.isPending}
                        onClick={() => cancel.mutate({ paymentId: p.id, reason: cancelling.reason.trim(), date: today() }, {
                          onSuccess: () => { setCancelling(null); toast.success(t("payroll_ledger.declaration_cancelled_toast")); },
                          onError: (error: Error) => toast.error(error.message),
                        })}>{t("payroll_ledger.declaration_confirm_cancel")}</Button>
                      <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setCancelling(null)}>{t("payroll_ledger.declaration_keep")}</Button>
                    </span>)
                  : <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setCancelling({ id: p.id, reason: "" })}>{t("payroll_ledger.declaration_cancel")}</Button>}
                </td>
              </tr>))}</tbody>
          </table>
        </div>)}
    </section>
  );
}
