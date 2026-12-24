import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { ExportButtons } from "@/components/ExportButtons";
import { usePayrollComponentLines, usePayrollLines, type PayrollRun } from "@/hooks/use-hr-data";
import { usePayrollPosting } from "@/hooks/use-payroll-posting";
import { buildPayrollBook, postingByAccount, type PayrollBookKind } from "@/lib/payroll-book";
import { formatNumber } from "@/lib/locale-format";

const selectClass = "h-8 rounded-md border border-input bg-background px-2 text-xs";

/**
 * Rapports RH : livre de paie d'un cycle comptabilisé (une ligne par salarié, une colonne par rubrique)
 * et son écriture regroupée par compte. Les montants sont ceux figés au cycle et ceux que le serveur comptabilise.
 */
export function PayrollBook({ runs, canExport }: { runs: PayrollRun[]; canExport: boolean }) {
  const { t } = useTranslation("hr");
  const [chosen, setChosen] = useState("");
  const run = runs.find((r) => r.id === chosen) ?? runs[0] ?? null;
  const components = usePayrollComponentLines(run?.id ?? null);
  const lines = usePayrollLines(run?.id ?? null);
  const posting = usePayrollPosting(run?.id ?? null, run?.updated_at);

  const book = useMemo(() => buildPayrollBook(components.data ?? []), [components.data]);
  const accounts = useMemo(() => postingByAccount(posting.data?.lines ?? []), [posting.data]);
  const employee = (id: string) => {
    const e = (lines.data ?? []).find((l) => l.employee_id === id)?.employee;
    return e ? { matricule: e.matricule, name: `${e.first_name} ${e.last_name}` } : { matricule: "—", name: id.slice(0, 8) };
  };
  const amount = (value: number | undefined) => (value ? formatNumber(value, { maximumFractionDigits: 2 }) : "");
  const kindLabel = (kind: PayrollBookKind) => t(`payroll_book.kind_${kind}`);
  const header = (c: { code: string; label: string; kind: PayrollBookKind }) => `${c.label} (${kindLabel(c.kind)})`;
  const exportRows = [
    ...book.rows.map((row) => ({ ...employee(row.employee_id), ...row.amounts } as Record<string, unknown>)),
    { matricule: "", name: t("payroll_book.total"), ...book.totals } as Record<string, unknown>,
  ];
  const exportColumns = [
    { key: "matricule", header: t("payroll_book.matricule") },
    { key: "name", header: t("payroll_book.employee") },
    ...book.columns.map((c) => ({ key: c.key, header: header(c) })),
  ];

  return (
    <Card data-testid="payroll-book">
      <CardHeader className="py-2 flex flex-row flex-wrap items-center justify-between gap-2">
        <CardTitle className="text-xs">{t("payroll_book.title")}</CardTitle>
        <div className="flex flex-wrap items-center gap-2">
          <Label htmlFor="payroll-book-run" className="text-xs">{t("payroll_book.run")}</Label>
          <select id="payroll-book-run" className={selectClass} value={run?.id ?? ""} onChange={(e) => setChosen(e.target.value)} disabled={!runs.length}>
            {runs.map((r) => <option key={r.id} value={r.id}>{r.period}{r.run_kind === "regularization" ? ` · ${t("payroll_book.regularization")}` : ""}{r.entry_piece ? ` · ${r.entry_piece}` : ""}</option>)}
          </select>
          <ExportButtons pdf={false} label={t("payroll_book.title")} rows={exportRows} columns={exportColumns}
            filename={`livre-de-paie-${run?.period ?? ""}`} sheetName={t("payroll_book.title")} disabled={!canExport || !book.rows.length} />
        </div>
      </CardHeader>
      <CardContent className="space-y-3 text-xs">
        {!run ? <p className="py-3 text-center text-muted-foreground">{t("payroll_book.no_run")}</p>
          : components.isPending || lines.isPending ? <p className="py-3 text-center text-muted-foreground">{t("payroll_ledger.loading")}</p>
          : components.isError || lines.isError ? <p className="py-3 text-center text-destructive">{t("payroll_ledger.unavailable")}</p>
          : book.rows.length === 0 ? <p className="py-3 text-center text-muted-foreground">{t("payroll_book.empty")}</p>
          : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs" aria-label={t("payroll_book.title")}>
                <thead><tr className="border-b border-border bg-muted/30 text-muted-foreground">
                  <th className="px-2 py-2 text-left">{t("payroll_book.matricule")}</th>
                  <th className="px-2 text-left">{t("payroll_book.employee")}</th>
                  {book.columns.map((c) => <th key={c.key} className="px-2 text-right" title={c.code}>{c.label}<div className="font-normal">{kindLabel(c.kind)}</div></th>)}
                </tr></thead>
                <tbody>
                  {book.rows.map((row) => {
                    const e = employee(row.employee_id);
                    return (
                      <tr key={row.employee_id} className="border-b border-border/50">
                        <td className="px-2 py-1.5 font-mono">{e.matricule}</td>
                        <td className="px-2">{e.name}</td>
                        {book.columns.map((c) => <td key={c.key} className="px-2 text-right tabular-nums">{amount(row.amounts[c.key])}</td>)}
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot><tr className="border-t border-border font-medium">
                  <td className="px-2 py-1.5" colSpan={2}>{t("payroll_book.total")}</td>
                  {book.columns.map((c) => <td key={c.key} className="px-2 text-right tabular-nums">{amount(book.totals[c.key])}</td>)}
                </tr></tfoot>
              </table>
            </div>
          )}

        {run && accounts.length > 0 && (
          <div data-testid="payroll-book-accounts">
            <h4 className="pb-1 font-medium">{t("payroll_book.accounts_title")}</h4>
            {/* Lignes régénérées par le serveur avec le paramétrage du jour : la pièce enregistrée fait foi. */}
            <p className="pb-1 text-muted-foreground">{run.entry_piece ? t("payroll_book.accounts_note_piece", { piece: run.entry_piece }) : t("payroll_book.accounts_note")}</p>
            <div className="overflow-x-auto">
              <table className="w-full text-xs" aria-label={t("payroll_book.accounts_title")}>
                <thead><tr className="border-b border-border bg-muted/30 text-muted-foreground">
                  <th className="px-2 py-2 text-left">{t("payroll_book.account")}</th>
                  <th className="px-2 text-left">{t("payroll_book.account_label")}</th>
                  <th className="px-2 text-right">{t("payroll_book.debit")}</th>
                  <th className="px-2 text-right">{t("payroll_book.credit")}</th>
                </tr></thead>
                <tbody>
                  {accounts.map((a) => (
                    <tr key={a.account} className="border-b border-border/50">
                      <td className="px-2 py-1.5 font-mono">{a.account}</td>
                      <td className="px-2">{a.label}</td>
                      <td className="px-2 text-right tabular-nums">{amount(a.debit)}</td>
                      <td className="px-2 text-right tabular-nums">{amount(a.credit)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
