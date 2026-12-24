import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableHeader, TableBody, TableHead, TableRow, TableCell } from "@/components/ui/table";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ExportButtons } from "@/components/ExportButtons";
import { usePayrollDeclaration } from "@/hooks/use-hr-data";
import { useMyAccess } from "@/hooks/use-my-access";
import { PayrollDeclarationSettlement } from "@/components/PayrollLedgerPanels";

import { tr } from "@/i18n";
import { formatNumber } from "@/lib/locale-format";
const n = (v: number) => formatNumber(Number(v), { maximumFractionDigits: 2 });
/** Mois précédent en heure locale (toISOString passerait en UTC et reculerait d'un mois à l'est de Greenwich). */
const previousMonth = () => {
  const d = new Date(); const m = d.getMonth();
  const year = m === 0 ? d.getFullYear() - 1 : d.getFullYear(), month = m === 0 ? 12 : m;
  return `${year}-${String(month).padStart(2, "0")}`;
};

/** V184 : déclaration sociale (par organisme paramétré) et fiscale d'une période, à partir des cycles comptabilisés
 * (V458 : seul un cycle comptabilisé constate une dette, que le règlement de la déclaration solde). Aucun taux ni format légal n'est fourni par l'application : tout vient des règles confirmées. */
export function PayrollDeclarations({ canExport }: { canExport: boolean }) {
  const [period, setPeriod] = useState(previousMonth);
  const q = usePayrollDeclaration(period || null);
  const { data: access } = useMyAccess();
  const canPay = (access?.permissions ?? []).includes("hr.payroll_payment_approve");
  const d = q.data;
  const cur = d?.currency ?? "";
  const social = (d?.social ?? []).map((s) => ({ organisme: s.organism ?? tr("hr:payroll_declarations.organisme_non_renseigne"), code: s.code, cotisation: s.label,
    salaries: s.employees, assiette_salariale: Number(s.employee_base), part_salariale: Number(s.employee_amount),
    assiette_patronale: Number(s.employer_base), part_patronale: Number(s.employer_amount), total: Number(s.total) }));
  const detail = (d?.social_lines ?? []).map((s) => ({ organisme: s.organism ?? tr("hr:payroll_declarations.organisme_non_renseigne"), code: s.code, matricule: s.matricule ?? "—",
    salarie: s.employee_name, assiette_salariale: Number(s.employee_base), part_salariale: Number(s.employee_amount),
    assiette_patronale: Number(s.employer_base), part_patronale: Number(s.employer_amount) }));
  const tax = (d?.tax_lines ?? []).map((t) => ({ matricule: t.matricule ?? "—", salarie: t.employee_name, brut: Number(t.gross), impot: Number(t.tax) }));
  const socialCols = [
    { key: "organisme" as const, header: tr("hr:payroll_declarations.organisme") }, { key: "code" as const, header: tr("hr:payroll_declarations.code") }, { key: "cotisation" as const, header: tr("hr:payroll_declarations.cotisation") },
    { key: "salaries" as const, header: tr("hr:payroll_declarations.salaries") }, { key: "assiette_salariale" as const, header: tr("hr:payroll_declarations.assiette_salariale") },
    { key: "part_salariale" as const, header: tr("hr:payroll_declarations.part_salariale") }, { key: "assiette_patronale" as const, header: tr("hr:payroll_declarations.assiette_patronale") },
    { key: "part_patronale" as const, header: tr("hr:payroll_declarations.part_patronale") }, { key: "total" as const, header: tr("hr:payroll_declarations.total_a_verser") },
  ];
  const detailCols = [
    { key: "organisme" as const, header: tr("hr:payroll_declarations.organisme") }, { key: "code" as const, header: tr("hr:payroll_declarations.code") }, { key: "matricule" as const, header: tr("hr:payroll_declarations.matricule") },
    { key: "salarie" as const, header: tr("hr:payroll_declarations.salarie") }, { key: "assiette_salariale" as const, header: tr("hr:payroll_declarations.assiette_salariale") },
    { key: "part_salariale" as const, header: tr("hr:payroll_declarations.part_salariale") }, { key: "assiette_patronale" as const, header: tr("hr:payroll_declarations.assiette_patronale") },
    { key: "part_patronale" as const, header: tr("hr:payroll_declarations.part_patronale") },
  ];
  const taxCols = [
    { key: "matricule" as const, header: tr("hr:payroll_declarations.matricule") }, { key: "salarie" as const, header: tr("hr:payroll_declarations.salarie") },
    { key: "brut" as const, header: tr("hr:payroll_declarations.salaire_brut") }, { key: "impot" as const, header: tr("hr:payroll_declarations.impot_retenu") },
  ];
  const totalSocial = social.reduce((s, r) => s + r.total, 0);
  return <Card>
    <CardHeader className="py-2 flex flex-row flex-wrap items-end justify-between gap-2">
      <CardTitle className="text-xs">{tr("hr:payroll_declarations.declarations_sociales_et_fiscales")}</CardTitle>
      <div className="space-y-1">
        <Label htmlFor="declaration-period" className="text-xs">{tr("hr:payroll_declarations.periode")}</Label>
        <Input id="declaration-period" type="month" value={period} onChange={(e) => setPeriod(e.target.value)} className="h-8 w-40 text-xs" />
      </div>
    </CardHeader>
    <CardContent className="space-y-4">
      {q.isError && <p role="alert" className="text-xs text-destructive">{tr("hr:payroll_declarations.declaration_illisible")}{q.error instanceof Error ? ` : ${q.error.message}` : "."}</p>}
      {d && <p role="status" className="text-xs text-muted-foreground">{d.runs_count}{" "}{tr("hr:payroll_declarations.cycle_s_approuve_s_ou_comptabilise")}{" "}{d.period}{" "}{tr("hr:payroll_declarations.brut")}{" "}{n(d.gross_total)} {cur}{" "}{tr("hr:payroll_declarations.cotisations")}{" "}{n(totalSocial)} {cur}{" "}{tr("hr:payroll_declarations.impot")}{" "}{n(d.tax_total)} {cur}</p>}

      <section aria-label={tr("hr:payroll_declarations.declaration_sociale_par_organisme")} className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-medium">{tr("hr:payroll_declarations.cotisations_par_organisme")}</h3>
          {canExport && <ExportButtons label={tr("hr:payroll_declarations.declaration_sociale")} rows={social} columns={socialCols} filename={`declaration-sociale-${period}`} disabled={!social.length} />}
        </div>
        <div className="overflow-x-auto rounded border"><Table aria-label={tr("hr:payroll_declarations.cotisations_par_organisme")} className="w-full text-xs">
          <TableHeader><TableRow>{socialCols.map((c) => <TableHead key={c.key} className="p-2">{c.header}</TableHead>)}</TableRow></TableHeader>
          <TableBody>
            {social.map((r) => <TableRow key={`${r.organisme}-${r.code}`} className="border-t">
              <TableCell className="p-2">{r.organisme}</TableCell><TableCell className="p-2 font-mono">{r.code}</TableCell><TableCell className="p-2">{r.cotisation}</TableCell>
              <TableCell className="p-2 text-right">{r.salaries}</TableCell><TableCell className="p-2 text-right">{n(r.assiette_salariale)}</TableCell>
              <TableCell className="p-2 text-right">{n(r.part_salariale)}</TableCell><TableCell className="p-2 text-right">{n(r.assiette_patronale)}</TableCell>
              <TableCell className="p-2 text-right">{n(r.part_patronale)}</TableCell><TableCell className="p-2 text-right font-semibold">{n(r.total)}</TableCell>
            </TableRow>)}
            {!social.length && <TableRow><TableCell colSpan={9} className="p-5 text-center text-muted-foreground">{tr("hr:payroll_declarations.aucune_cotisation_sur_cette_periode")}</TableCell></TableRow>}
          </TableBody>
        </Table></div>
        {canExport && detail.length > 0 && <div className="flex justify-end"><ExportButtons label={tr("hr:payroll_declarations.liste_nominative_des_cotisations")} rows={detail} columns={detailCols} filename={`declaration-sociale-nominative-${period}`} /></div>}
      </section>

      <section aria-label={tr("hr:payroll_declarations.declaration_fiscale")} className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-medium">{tr("hr:payroll_declarations.impot_sur_salaires_retenu")}</h3>
          {canExport && <ExportButtons label={tr("hr:payroll_declarations.declaration_fiscale")} rows={tax} columns={taxCols} filename={`declaration-fiscale-${period}`} disabled={!tax.length} />}
        </div>
        <div className="overflow-x-auto rounded border"><Table aria-label={tr("hr:payroll_declarations.impot_sur_salaires_par_salarie")} className="w-full text-xs">
          <TableHeader><TableRow>{taxCols.map((c) => <TableHead key={c.key} className="p-2">{c.header}</TableHead>)}</TableRow></TableHeader>
          <TableBody>
            {tax.map((r, i) => <TableRow key={`${r.matricule}-${i}`} className="border-t">
              <TableCell className="p-2 font-mono">{r.matricule}</TableCell><TableCell className="p-2">{r.salarie}</TableCell>
              <TableCell className="p-2 text-right">{n(r.brut)}</TableCell><TableCell className="p-2 text-right font-semibold">{n(r.impot)}</TableCell>
            </TableRow>)}
            {!tax.length && <TableRow><TableCell colSpan={4} className="p-5 text-center text-muted-foreground">{tr("hr:payroll_declarations.aucun_salaire_sur_cette_periode")}</TableCell></TableRow>}
          </TableBody>
        </Table></div>
      </section>
      <p className="text-[11px] text-muted-foreground">{tr("hr:payroll_declarations.organismes_codes_et_taux_viennent_des")}</p>
      {period && <PayrollDeclarationSettlement period={period} canPay={canPay} />}
    </CardContent>
  </Card>;
}
