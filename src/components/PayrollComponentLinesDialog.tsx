import { Table, TableHeader, TableBody, TableHead, TableRow, TableCell } from "@/components/ui/table";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useHrCompanyContext, usePayrollComponentLines, usePayrollYearToDate } from "@/hooks/use-hr-data";
import { exportToCSV } from "@/lib/csv-export";

import { exportDocument } from "@/components/DocumentDetail";
import { toast } from "sonner";
import { bulletinLines, yearToDateTitle } from "@/lib/payroll-bulletin-lines";
import { dateFr } from "@/lib/document-pdf";
import { paymentMethodLabel } from "@/lib/payroll-payment";

import { tr } from "@/i18n";
import { formatNumber } from "@/lib/locale-format";
type Row = { code: string; label: string; type: string; base: number | string; rate: number | string | null; amount: number | string; source: string };
const columns = [
  { key: "code" as const, get header() { return tr("hr:payroll_component_lines_dialog.code"); } }, { key: "label" as const, get header() { return tr("hr:payroll_component_lines_dialog.rubrique"); } },
  { key: "type" as const, get header() { return tr("hr:payroll_component_lines_dialog.nature"); } }, { key: "base" as const, get header() { return tr("hr:payroll_component_lines_dialog.base"); } },
  { key: "rate" as const, get header() { return tr("hr:payroll_component_lines_dialog.taux"); } }, { key: "amount" as const, get header() { return tr("hr:payroll_component_lines_dialog.montant"); } },
  { key: "source" as const, get header() { return tr("hr:payroll_component_lines_dialog.origine"); } },
];

export function PayrollComponentLinesDialog({ runId, run, employee, open, onOpenChange, canExport }: {
  runId: string; run: { period: string; pay_date: string; payroll_currency_code: string | null };
  employee: {
    id: string; name: string; gross: number; deductions: number; taxes: number; net: number; employerCharges: number;
    /** Identité imprimée sur le bulletin ; l'emploi est le libellé du référentiel, le service celui photographié sur la ligne. */
    matricule?: string | null; jobTitle?: string | null; department?: string | null; hireDate?: string | null;
    /** V173 : mode de règlement de la fiche salarié ; absent quand l'utilisateur n'a pas le droit bancaire. */
    paymentMethod?: string | null;
  } | null;
  open: boolean; onOpenChange: (open: boolean) => void; canExport: boolean;
}) {
  const query = usePayrollComponentLines(open && employee ? runId : null, employee?.id ?? null);
  const company = useHrCompanyContext();
  const ytd = usePayrollYearToDate(open && employee ? runId : null, employee?.id ?? null);
  const rows: Row[] = bulletinLines(query.data ?? []).map((line) => ({
    code: line.code_snapshot, label: line.label_snapshot,
    type: line.kind === "earning" ? tr("hr:payroll_component_history.gain") : line.kind === "deduction" ? tr("hr:payroll_component_history.retenue") : tr("hr:payroll_component_history.charge_employeur"),
    base: Number(line.calculation_base), rate: line.rate_snapshot == null ? null : Number(line.rate_snapshot),
    amount: Number(line.amount), source: line.source_type === "base_salary" ? tr("hr:payroll_component_lines_dialog.base_salary") : line.source_type === "employee_assignment" ? tr("hr:payroll_component_lines_dialog.periodic_assignment")
      : line.source_type === "contribution" ? tr("hr:payroll_component_lines_dialog.contribution_rules") : tr("hr:payroll_component_lines_dialog.approved_variable"),
  }));
  const file = `bulletin-${employee?.id.slice(0, 8)}-${runId.slice(0, 8)}`;
  const currency = run.payroll_currency_code || tr("hr:payroll_component_lines_dialog.devise_non_enregistree");
  const employer = company.data?.legal_name || company.data?.name || tr("hr:payroll_component_lines_dialog.identite_employeur_non_renseignee");
  const employerDetails = [company.data?.address, company.data?.phone, company.data?.email,
    company.data?.rccm ? tr("hr:payroll_component_lines_dialog.rccm_rccm", { rccm: company.data.rccm }) : null,
    company.data?.tax_id ? tr("hr:payroll_component_lines_dialog.n_fiscal_tax_id", { tax_id: company.data.tax_id }) : null].filter(Boolean).join(" · ");
  const K = "hr:payroll_component_lines_dialog";
  // Référence imprimée : période, matricule et cycle (le cycle distingue un bulletin de régularisation du même mois).
  const reference = `BUL-${run.period}-${employee?.matricule || "?"}-${runId.slice(0, 8).toUpperCase()}`;
  const paymentMethod = employee?.paymentMethod ? paymentMethodLabel(employee.paymentMethod) : tr(`${K}.non_renseigne`);
  const money = (value: number) => `${formatNumber(value, { maximumFractionDigits: 2 })} ${currency}`;
  const summary = employee ? tr("hr:payroll_component_lines_dialog.brut_v_retenues_v2_impot_v3", { v: money(employee.gross), v2: money(employee.deductions), v3: money(employee.taxes), v4: money(employee.net), v5: money(employee.employerCharges) }) : "";
  const exportRows: Row[] = employee ? [
    { code: "SALARIE", label: employee.name, type: tr("hr:payroll_component_lines_dialog.employee_identity"), base: "", rate: null, amount: "", source: employee.id },
    { code: "SOCIÉTÉ", label: employer, type: employerDetails, base: "", rate: null, amount: "", source: tr("hr:payroll_component_lines_dialog.employer_identity") },
    { code: "PÉRIODE", label: run.period, type: tr("hr:payroll_component_lines_dialog.payment_planned_on", { date: dateFr(run.pay_date ?? "") }), base: "", rate: null, amount: "", source: currency },
    { code: "REGLEMENT", label: paymentMethod, type: tr(`${K}.mode_de_reglement`), base: "", rate: null, amount: "", source: "" },
    ...[
      ["TOTAL_BRUT", tr("hr:payroll_component_lines_dialog.brut"), employee.gross], ["TOTAL_RETENUES", tr("hr:payroll_component_lines_dialog.retenues_salariales"), employee.deductions],
      ["TOTAL_IMPOT", tr("hr:payroll_component_lines_dialog.impot"), employee.taxes], ["NET_A_PAYER", tr("hr:payroll_component_lines_dialog.net_a_payer"), employee.net],
      ["CHARGES_EMPLOYEUR", tr("hr:payroll_component_lines_dialog.charges_employeur"), employee.employerCharges],
    ].map(([code, label, amount]) => ({ code: String(code), label: String(label), type: tr("hr:payroll_component_lines_dialog.employee_run_total"), base: "", rate: null, amount: Number(amount), source: currency })),
    ...(ytd.data ? ([
      ["CUMUL_BRUT", tr("hr:payroll_component_lines_dialog.brut"), ytd.data.gross], ["CUMUL_RETENUES", tr("hr:payroll_component_lines_dialog.retenues_salariales"), ytd.data.deductions],
      ["CUMUL_IMPOT", tr("hr:payroll_component_lines_dialog.impot"), ytd.data.taxes], ["CUMUL_NET", tr("hr:payroll_component_lines_dialog.net_paye"), ytd.data.net],
      ["CUMUL_CHARGES", tr("hr:payroll_component_lines_dialog.charges_employeur"), ytd.data.employer_charges],
    ] as const).map(([code, label, amount]) => ({ code, label, type: yearToDateTitle(ytd.data!), base: "", rate: null, amount: Number(amount), source: currency })) : []),
    ...rows,
  ] : rows;
  const exportDisabled = query.isLoading || query.isError || company.isLoading || company.isError || ytd.isLoading || ytd.isError
    || !company.data || !employee || !run.payroll_currency_code || !rows.length;
  // Bulletin au format document (identité de la société, salarié, rubriques, totaux, net à payer en lettres,
  // signatures) : même mise en page en PDF et en Excel.
  const bulletin = (kind: "pdf" | "xlsx") => exportDocument(kind, {
    title: tr("hr:payroll_component_lines_dialog.bulletin_de_paie"), fileName: file, subtitle: tr("hr:payroll_component_lines_dialog.periode_period", { period: run.period }),
    currency: run.payroll_currency_code, amountInWords: true,
    // Une information absente est écrite comme telle : le salarié voit ce qui manque au lieu d'une ligne omise.
    header: [[tr("hr:payroll_component_lines_dialog.salarie"), employee?.name ?? "—"], [tr("hr:payroll_component_lines_dialog.matricule"), employee?.matricule || tr("hr:payroll_component_lines_dialog.non_renseigne")],
      [tr("hr:payroll_component_lines_dialog.emploi"), employee?.jobTitle || tr("hr:payroll_component_lines_dialog.non_renseigne")], [tr("hr:payroll_component_lines_dialog.service"), employee?.department || tr("hr:payroll_component_lines_dialog.non_renseigne")],
      [tr("hr:payroll_component_lines_dialog.date_d_entree"), employee?.hireDate ? dateFr(employee.hireDate) : tr("hr:payroll_component_lines_dialog.non_renseignee")],
      [tr("hr:payroll_component_lines_dialog.periode"), run.period], [tr("hr:payroll_component_lines_dialog.date_de_paiement"), dateFr(run.pay_date)], [tr("hr:payroll_component_lines_dialog.devise"), currency], [tr(`${K}.mode_de_reglement`), paymentMethod], [tr(`${K}.reference_bulletin`), reference]],
    columns: [{ label: tr("hr:payroll_component_lines_dialog.rubrique") }, { label: tr("hr:payroll_component_lines_dialog.libelle") }, { label: tr("hr:payroll_component_lines_dialog.nature") }, { label: tr("hr:payroll_component_lines_dialog.base"), align: "right" }, { label: tr("hr:payroll_component_lines_dialog.taux"), align: "right" }, { label: tr("hr:payroll_component_lines_dialog.montant"), align: "right" }],
    rows: rows.map((r) => [r.code, r.label, r.type, r.base === "" ? "" : formatNumber(Number(r.base), { maximumFractionDigits: 2 }),
      r.rate == null ? "" : `${formatNumber(Number(r.rate), { maximumFractionDigits: 4 })}`, formatNumber(Number(r.amount), { maximumFractionDigits: 2 })]),
    footer: employee ? [[tr("hr:payroll_component_lines_dialog.salaire_brut"), money(employee.gross)], [tr("hr:payroll_component_lines_dialog.retenues_salariales"), money(employee.deductions)], [tr("hr:payroll_component_lines_dialog.impot_sur_salaire"), money(employee.taxes)],
      [tr("hr:payroll_component_lines_dialog.net_a_payer"), money(employee.net), true], [tr("hr:payroll_component_lines_dialog.charges_patronales_information"), money(employee.employerCharges)],
      ...(ytd.data ? [[yearToDateTitle(ytd.data), tr("hr:payroll_component_lines_dialog.brut_v_retenues_v2_impot_v3_2", { v: money(Number(ytd.data.gross)), v2: money(Number(ytd.data.deductions)), v3: money(Number(ytd.data.taxes)), v4: money(Number(ytd.data.net)) })] as [string, string]] : [])] : [],
    notes: `${tr("hr:payroll_component_lines_dialog.bulletin_a_conserver_sans_limitation_de")} ${tr(`${K}.confidentiel`)}`,
    signatures: [tr("hr:payroll_component_lines_dialog.l_employeur"), tr("hr:payroll_component_lines_dialog.le_salarie_pour_acquit")],
  });
  const pdf = async () => {
    try { await bulletin("pdf"); }
    catch (error) { toast.error(error instanceof Error ? error.message : tr("hr:payroll_component_lines_dialog.echec_de_l_export_pdf")); }
  };

  return <Dialog open={open} onOpenChange={onOpenChange}><DialogContent className="max-w-4xl">
    <DialogHeader><DialogTitle>{tr("hr:payroll_component_lines_dialog.bulletin_de_paie_2")}{" "}{employee?.name}</DialogTitle><DialogDescription>{employer}{employerDetails ? ` · ${employerDetails}` : ""}{" "}{tr("hr:payroll_component_lines_dialog.periode_2")}{" "}{run.period}{" "}{tr("hr:payroll_component_lines_dialog.paiement_prevu_le")}{" "}{run.pay_date}{" "}{tr("hr:payroll_component_lines_dialog.devise_2")}{" "}{currency}</DialogDescription></DialogHeader>
    {company.isError && <p role="alert" className="text-xs text-warning">{tr("hr:payroll_component_lines_dialog.identite_de_la_societe_indisponible_le")}</p>}
    {employee && <div className="grid grid-cols-2 lg:grid-cols-5 gap-2 text-xs">
      {[[tr("hr:payroll_component_lines_dialog.brut"), employee.gross], [tr("hr:payroll_component_lines_dialog.retenues"), employee.deductions], [tr("hr:payroll_component_lines_dialog.impot"), employee.taxes], [tr("hr:payroll_component_lines_dialog.net_a_payer"), employee.net], [tr("hr:payroll_component_lines_dialog.charges_employeur"), employee.employerCharges]].map(([label, amount]) =>
        <div key={String(label)} className="rounded border p-2"><div className="text-[10px] uppercase text-muted-foreground">{String(label)}</div><div className="font-semibold">{money(Number(amount))}</div></div>)}
    </div>}
    {ytd.data && <section aria-label={tr("hr:payroll_component_lines_dialog.cumuls_de_l_annee")} className="rounded border border-border p-2 text-xs">
      <p className="mb-1 font-medium">{yearToDateTitle(ytd.data)} · {ytd.data.runs_count}{" "}{tr("hr:payroll_component_lines_dialog.cycle_s")}</p>
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-2">
        {([[tr("hr:payroll_component_lines_dialog.brut"), ytd.data.gross], [tr("hr:payroll_component_lines_dialog.retenues"), ytd.data.deductions], [tr("hr:payroll_component_lines_dialog.impot"), ytd.data.taxes], [tr("hr:payroll_component_lines_dialog.net_paye"), ytd.data.net], [tr("hr:payroll_component_lines_dialog.charges_employeur"), ytd.data.employer_charges]] as const).map(([label, amount]) =>
          <div key={label}><div className="text-[10px] uppercase text-muted-foreground">{label}</div><div className="font-semibold">{money(Number(amount))}</div></div>)}
      </div>
    </section>}
    {ytd.isError && <div role="alert" className="text-xs text-destructive">{tr("hr:payroll_component_lines_dialog.cumuls_annuels_illisibles")}{ytd.error instanceof Error ? ` : ${ytd.error.message}` : "."}{" "}{tr("hr:payroll_component_lines_dialog.l_export_est_bloque")}</div>}
    {query.isError && <div role="alert" className="text-xs text-destructive">{tr("hr:payroll_component_lines_dialog.detail_non_disponible")}{query.error instanceof Error ? ` : ${query.error.message}` : "."}{" "}{tr("hr:payroll_component_lines_dialog.l_export_est_bloque")}</div>}
    {query.isLoading ? <p className="py-6 text-center text-xs text-muted-foreground">{tr("hr:payroll_component_lines_dialog.chargement")}</p> : <>
      {canExport && <div className="flex justify-end gap-2 flex-wrap"><Button size="sm" variant="outline" disabled={exportDisabled} onClick={() => exportToCSV(exportRows, columns, `${file}.csv`)}>CSV</Button><Button size="sm" variant="outline" disabled={exportDisabled} onClick={() => void bulletin("xlsx")}>{tr("hr:payroll_component_lines_dialog.excel")}</Button><Button size="sm" variant="outline" disabled={exportDisabled} onClick={() => void pdf()}>PDF</Button></div>}
      <div className="max-h-[55vh] overflow-auto rounded border"><Table aria-label={tr("hr:payroll_component_lines_dialog.detail_des_rubriques_du_bulletin")} mobileColumns={columns.map((col, index) => ({ label: col.header, kind: index === 1 ? "primary" as const : undefined }))} className="w-full text-left text-xs md:min-w-[40rem]"><TableHeader className="sticky top-0 bg-muted"><TableRow>{columns.map((col) => <TableHead key={col.key} className="p-2">{col.header}</TableHead>)}</TableRow></TableHeader><TableBody>{rows.map((row, i) => <TableRow key={`${row.code}-${i}`} className="border-t"><TableCell className="p-2 font-mono">{row.code}</TableCell><TableCell className="p-2">{row.label}</TableCell><TableCell className="p-2">{row.type}</TableCell><TableCell className="p-2 text-right">{typeof row.base === "number" ? formatNumber(row.base) : row.base}</TableCell><TableCell className="p-2 text-right">{row.rate == null ? "—" : typeof row.rate === "number" ? `${row.rate}%` : row.rate}</TableCell><TableCell className="p-2 text-right font-semibold">{typeof row.amount === "number" ? formatNumber(row.amount) : row.amount}</TableCell><TableCell className="p-2">{row.source}</TableCell></TableRow>)}{!rows.length && <TableRow><TableCell colSpan={7} className="p-5 text-center text-muted-foreground">{tr("hr:payroll_component_lines_dialog.aucun_detail_de_paie_conserve_pour")}</TableCell></TableRow>}</TableBody></Table></div>
    </>}
  </DialogContent></Dialog>;
}
