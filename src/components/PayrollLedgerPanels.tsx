import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { StatusBadge } from "@/components/StatusBadge";
import { useMyAccess } from "@/hooks/use-my-access";
import { formatNumber } from "@/lib/locale-format";
import {
  DEFAULT_PAYROLL_LEDGER_SETTINGS, PAYROLL_CLOSE_CONTROLS, usePayrollLedgerReconciliation, usePayrollLedgerSettings,
  useSavePayrollLedgerSettings, type PayrollCloseControl, type PayrollLedgerSettings,
} from "@/hooks/use-payroll-ledger";

const today = () => new Date().toISOString().slice(0, 10);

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
  const change = (patch: Partial<PayrollLedgerSettings>) => save.mutate(patch, {
    onSuccess: () => toast.success(t("payroll_ledger.settings_saved")),
    onError: (error: Error) => toast.error(error.message),
  });
  const selectClass = "h-8 rounded-md border border-input bg-background px-2 text-xs";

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
