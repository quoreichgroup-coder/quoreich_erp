import { useState } from "react";
import { Table, TableHeader, TableBody, TableHead, TableRow, TableCell } from "@/components/ui/table";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ExportButtons } from "@/components/ExportButtons";
import { usePayrollPayableBalances } from "@/hooks/use-hr-data";

import { tr } from "@/i18n";
import { formatNumber } from "@/lib/locale-format";
const amount = (v: number) => formatNumber(Number(v), { maximumFractionDigits: 2 });

/** V183 : ce que l'entreprise doit encore à chaque salarié (net comptabilisé − net payé), compte collectif 422. */
export function PayrollPayableBalances() {
  const [asOf, setAsOf] = useState(() => new Date().toISOString().slice(0, 10));
  const query = usePayrollPayableBalances(asOf || null);
  const rows = (query.data ?? []).map((r) => ({
    matricule: r.matricule ?? "—", salarie: r.employee_name, credit: Number(r.credited), debit: Number(r.debited), solde: Number(r.balance),
  }));
  const total = rows.reduce((sum, r) => sum + r.solde, 0);
  const columns = [
    { key: "matricule" as const, header: tr("hr:payroll_payable_balances.matricule") }, { key: "salarie" as const, header: tr("hr:payroll_payable_balances.salarie") },
    { key: "credit" as const, header: tr("hr:payroll_payable_balances.net_comptabilise") }, { key: "debit" as const, header: tr("hr:payroll_payable_balances.net_paye") },
    { key: "solde" as const, header: tr("hr:payroll_payable_balances.reste_du") },
  ];
  return <div className="space-y-3">
    <div className="flex flex-wrap items-end justify-between gap-2">
      <div className="space-y-1">
        <Label htmlFor="payable-as-of" className="text-xs">{tr("hr:payroll_payable_balances.solde_au")}</Label>
        <Input id="payable-as-of" type="date" value={asOf} onChange={(e) => setAsOf(e.target.value)} className="h-8 w-40 text-xs" />
      </div>
      <ExportButtons label={tr("hr:payroll_payable_balances.soldes_dus_par_salarie")} rows={rows} columns={columns} filename={`soldes-dus-salaries-${asOf}`} disabled={!rows.length} />
    </div>
    {query.isError && <p role="alert" className="text-xs text-destructive">{tr("hr:payroll_payable_balances.soldes_illisibles")}{query.error instanceof Error ? ` : ${query.error.message}` : "."}</p>}
    <div className="overflow-x-auto rounded border">
      <Table aria-label={tr("hr:payroll_payable_balances.soldes_du_net_a_payer_par")} className="w-full text-xs">
        <TableHeader><TableRow>{columns.map((c) => <TableHead key={c.key} className={c.key === "matricule" || c.key === "salarie" ? "p-2" : "p-2 text-right"}>{c.header}</TableHead>)}</TableRow></TableHeader>
        <TableBody>
          {rows.map((r, i) => <TableRow key={`${r.matricule}-${i}`} className="border-t">
            <TableCell className="p-2 font-mono">{r.matricule}</TableCell><TableCell className="p-2">{r.salarie}</TableCell>
            <TableCell className="p-2 text-right">{amount(r.credit)}</TableCell><TableCell className="p-2 text-right">{amount(r.debit)}</TableCell>
            <TableCell className={`p-2 text-right font-semibold ${r.solde < 0 ? "text-destructive" : ""}`}>{amount(r.solde)}</TableCell>
          </TableRow>)}
          {!rows.length && !query.isLoading && <TableRow><TableCell colSpan={5} className="p-5 text-center text-muted-foreground">{tr("hr:payroll_payable_balances.aucun_net_a_payer_comptabilise_a")}</TableCell></TableRow>}
          {rows.length > 0 && <TableRow className="border-t bg-muted/40"><TableCell colSpan={4} className="p-2 font-medium">{tr("hr:payroll_payable_balances.total_du_au_personnel")}</TableCell><TableCell className="p-2 text-right font-semibold">{amount(total)}</TableCell></TableRow>}
        </TableBody>
      </Table>
    </div>
    <p className="text-[11px] text-muted-foreground">{tr("hr:payroll_payable_balances.un_solde_negatif_est_un_trop")}</p>
  </div>;
}
