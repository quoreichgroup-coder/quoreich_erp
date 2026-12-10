import { Table, TableHeader, TableBody, TableHead, TableRow, TableCell } from "@/components/ui/table";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useHrCompanyContext, usePayrollComponentLines, usePayrollYearToDate } from "@/hooks/use-hr-data";
import { exportToCSV } from "@/lib/csv-export";

import { exportDocument } from "@/components/DocumentDetail";
import { toast } from "sonner";
import { bulletinLines, yearToDateTitle } from "@/lib/payroll-bulletin-lines";
import { dateFr } from "@/lib/document-pdf";

type Row = { code: string; label: string; type: string; base: number | string; rate: number | string | null; amount: number | string; source: string };
const columns = [
  { key: "code" as const, header: "Code" }, { key: "label" as const, header: "Rubrique" },
  { key: "type" as const, header: "Nature" }, { key: "base" as const, header: "Base" },
  { key: "rate" as const, header: "Taux" }, { key: "amount" as const, header: "Montant" },
  { key: "source" as const, header: "Origine" },
];

export function PayrollComponentLinesDialog({ runId, run, employee, open, onOpenChange, canExport }: {
  runId: string; run: { period: string; pay_date: string; payroll_currency_code: string | null };
  employee: {
    id: string; name: string; gross: number; deductions: number; taxes: number; net: number; employerCharges: number;
    /** Identité imprimée sur le bulletin ; l'emploi est le libellé du référentiel, le service celui photographié sur la ligne. */
    matricule?: string | null; jobTitle?: string | null; department?: string | null; hireDate?: string | null;
  } | null;
  open: boolean; onOpenChange: (open: boolean) => void; canExport: boolean;
}) {
  const query = usePayrollComponentLines(open && employee ? runId : null, employee?.id ?? null);
  const company = useHrCompanyContext();
  const ytd = usePayrollYearToDate(open && employee ? runId : null, employee?.id ?? null);
  const rows: Row[] = bulletinLines(query.data ?? []).map((line) => ({
    code: line.code_snapshot, label: line.label_snapshot,
    type: line.kind === "earning" ? "Gain" : line.kind === "deduction" ? "Retenue" : "Charge employeur",
    base: Number(line.calculation_base), rate: line.rate_snapshot == null ? null : Number(line.rate_snapshot),
    amount: Number(line.amount), source: line.source_type === "base_salary" ? "Salaire de base" : line.source_type === "employee_assignment" ? "Affectation périodique"
      : line.source_type === "contribution" ? "Cotisation (règles de paie)" : "Variable approuvée",
  }));
  const file = `bulletin-${employee?.id.slice(0, 8)}-${runId.slice(0, 8)}`;
  const currency = run.payroll_currency_code || "Devise non enregistrée";
  const employer = company.data?.legal_name || company.data?.name || "Identité employeur non renseignée";
  const employerDetails = [company.data?.address, company.data?.phone, company.data?.email,
    company.data?.rccm ? `RCCM ${company.data.rccm}` : null,
    company.data?.tax_id ? `N° fiscal ${company.data.tax_id}` : null].filter(Boolean).join(" · ");
  const money = (value: number) => `${value.toLocaleString("fr-FR", { maximumFractionDigits: 2 })} ${currency}`;
  const summary = employee ? `Brut ${money(employee.gross)} · Retenues ${money(employee.deductions)} · Impôt ${money(employee.taxes)} · Net à payer ${money(employee.net)} · Charges employeur ${money(employee.employerCharges)}` : "";
  const exportRows: Row[] = employee ? [
    { code: "SALARIE", label: employee.name, type: "Identité du salarié", base: "", rate: null, amount: "", source: employee.id },
    { code: "SOCIÉTÉ", label: employer, type: employerDetails, base: "", rate: null, amount: "", source: "Identité employeur" },
    { code: "PÉRIODE", label: run.period, type: `Paiement prévu le ${dateFr(run.pay_date ?? "")}`, base: "", rate: null, amount: "", source: currency },
    ...[
      ["TOTAL_BRUT", "Brut", employee.gross], ["TOTAL_RETENUES", "Retenues salariales", employee.deductions],
      ["TOTAL_IMPOT", "Impôt", employee.taxes], ["NET_A_PAYER", "Net à payer", employee.net],
      ["CHARGES_EMPLOYEUR", "Charges employeur", employee.employerCharges],
    ].map(([code, label, amount]) => ({ code: String(code), label: String(label), type: "Total cycle salarié", base: "", rate: null, amount: Number(amount), source: currency })),
    ...(ytd.data ? ([
      ["CUMUL_BRUT", "Brut", ytd.data.gross], ["CUMUL_RETENUES", "Retenues salariales", ytd.data.deductions],
      ["CUMUL_IMPOT", "Impôt", ytd.data.taxes], ["CUMUL_NET", "Net payé", ytd.data.net],
      ["CUMUL_CHARGES", "Charges employeur", ytd.data.employer_charges],
    ] as const).map(([code, label, amount]) => ({ code, label, type: yearToDateTitle(ytd.data!), base: "", rate: null, amount: Number(amount), source: currency })) : []),
    ...rows,
  ] : rows;
  const exportDisabled = query.isLoading || query.isError || company.isLoading || company.isError || ytd.isLoading || ytd.isError
    || !company.data || !employee || !run.payroll_currency_code || !rows.length;
  // Bulletin au format document (identité de la société, salarié, rubriques, totaux, net à payer en lettres,
  // signatures) : même mise en page en PDF et en Excel.
  const bulletin = (kind: "pdf" | "xlsx") => exportDocument(kind, {
    title: "Bulletin de paie", fileName: file, subtitle: `Période ${run.period}`,
    currency: run.payroll_currency_code, amountInWords: true,
    // Une information absente est écrite comme telle : le salarié voit ce qui manque au lieu d'une ligne omise.
    header: [["Salarié", employee?.name ?? "—"], ["Matricule", employee?.matricule || "non renseigné"],
      ["Emploi", employee?.jobTitle || "non renseigné"], ["Service", employee?.department || "non renseigné"],
      ["Date d'entrée", employee?.hireDate ? dateFr(employee.hireDate) : "non renseignée"],
      ["Période", run.period], ["Date de paiement", dateFr(run.pay_date)], ["Devise", currency]],
    columns: [{ label: "Rubrique" }, { label: "Libellé" }, { label: "Nature" }, { label: "Base", align: "right" }, { label: "Taux", align: "right" }, { label: "Montant", align: "right" }],
    rows: rows.map((r) => [r.code, r.label, r.type, r.base === "" ? "" : Number(r.base).toLocaleString("fr-FR", { maximumFractionDigits: 2 }),
      r.rate == null ? "" : `${Number(r.rate).toLocaleString("fr-FR", { maximumFractionDigits: 4 })}`, Number(r.amount).toLocaleString("fr-FR", { maximumFractionDigits: 2 })]),
    footer: employee ? [["Salaire brut", money(employee.gross)], ["Retenues salariales", money(employee.deductions)], ["Impôt sur salaire", money(employee.taxes)],
      ["Net à payer", money(employee.net), true], ["Charges patronales (information)", money(employee.employerCharges)],
      ...(ytd.data ? [[yearToDateTitle(ytd.data), `Brut ${money(Number(ytd.data.gross))} · Retenues ${money(Number(ytd.data.deductions))} · Impôt ${money(Number(ytd.data.taxes))} · Net ${money(Number(ytd.data.net))}`] as [string, string]] : [])] : [],
    notes: "Bulletin à conserver sans limitation de durée.",
    signatures: ["L'employeur", "Le salarié (pour acquit)"],
  });
  const pdf = async () => {
    try { await bulletin("pdf"); }
    catch (error) { toast.error(error instanceof Error ? error.message : "Échec de l’export PDF."); }
  };

  return <Dialog open={open} onOpenChange={onOpenChange}><DialogContent className="max-w-4xl">
    <DialogHeader><DialogTitle>Bulletin de paie · {employee?.name}</DialogTitle><DialogDescription>{employer}{employerDetails ? ` · ${employerDetails}` : ""} · Période {run.period} · Paiement prévu le {run.pay_date} · Devise : {currency}</DialogDescription></DialogHeader>
    {company.isError && <p role="alert" className="text-xs text-warning">Identité de la société indisponible ; le bulletin n'affichera que les informations de période et de devise.</p>}
    {employee && <div className="grid grid-cols-2 lg:grid-cols-5 gap-2 text-xs">
      {[['Brut', employee.gross], ['Retenues', employee.deductions], ['Impôt', employee.taxes], ['Net à payer', employee.net], ['Charges employeur', employee.employerCharges]].map(([label, amount]) =>
        <div key={String(label)} className="rounded border p-2"><div className="text-[10px] uppercase text-muted-foreground">{String(label)}</div><div className="font-semibold">{money(Number(amount))}</div></div>)}
    </div>}
    {ytd.data && <section aria-label="Cumuls de l'année" className="rounded border border-border p-2 text-xs">
      <p className="mb-1 font-medium">{yearToDateTitle(ytd.data)} · {ytd.data.runs_count} cycle(s)</p>
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-2">
        {([["Brut", ytd.data.gross], ["Retenues", ytd.data.deductions], ["Impôt", ytd.data.taxes], ["Net payé", ytd.data.net], ["Charges employeur", ytd.data.employer_charges]] as const).map(([label, amount]) =>
          <div key={label}><div className="text-[10px] uppercase text-muted-foreground">{label}</div><div className="font-semibold">{money(Number(amount))}</div></div>)}
      </div>
    </section>}
    {ytd.isError && <div role="alert" className="text-xs text-destructive">Cumuls annuels illisibles{ytd.error instanceof Error ? ` : ${ytd.error.message}` : "."} L’export est bloqué.</div>}
    {query.isError && <div role="alert" className="text-xs text-destructive">Détail non disponible{query.error instanceof Error ? ` : ${query.error.message}` : "."} L’export est bloqué.</div>}
    {query.isLoading ? <p className="py-6 text-center text-xs text-muted-foreground">Chargement…</p> : <>
      {canExport && <div className="flex justify-end gap-2 flex-wrap"><Button size="sm" variant="outline" disabled={exportDisabled} onClick={() => exportToCSV(exportRows, columns, `${file}.csv`)}>CSV</Button><Button size="sm" variant="outline" disabled={exportDisabled} onClick={() => void bulletin("xlsx")}>Excel</Button><Button size="sm" variant="outline" disabled={exportDisabled} onClick={() => void pdf()}>PDF</Button></div>}
      <div className="max-h-[55vh] overflow-auto rounded border"><Table aria-label="Détail des rubriques du bulletin" mobileColumns={columns.map((col, index) => ({ label: col.header, kind: index === 1 ? "primary" as const : undefined }))} className="w-full text-left text-xs md:min-w-[40rem]"><TableHeader className="sticky top-0 bg-muted"><TableRow>{columns.map((col) => <TableHead key={col.key} className="p-2">{col.header}</TableHead>)}</TableRow></TableHeader><TableBody>{rows.map((row, i) => <TableRow key={`${row.code}-${i}`} className="border-t"><TableCell className="p-2 font-mono">{row.code}</TableCell><TableCell className="p-2">{row.label}</TableCell><TableCell className="p-2">{row.type}</TableCell><TableCell className="p-2 text-right">{typeof row.base === "number" ? row.base.toLocaleString("fr-FR") : row.base}</TableCell><TableCell className="p-2 text-right">{row.rate == null ? "—" : typeof row.rate === "number" ? `${row.rate}%` : row.rate}</TableCell><TableCell className="p-2 text-right font-semibold">{typeof row.amount === "number" ? row.amount.toLocaleString("fr-FR") : row.amount}</TableCell><TableCell className="p-2">{row.source}</TableCell></TableRow>)}{!rows.length && <TableRow><TableCell colSpan={7} className="p-5 text-center text-muted-foreground">Aucun détail de paie conservé pour cette ligne.</TableCell></TableRow>}</TableBody></Table></div>
    </>}
  </DialogContent></Dialog>;
}
