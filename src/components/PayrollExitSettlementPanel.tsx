import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { exportDocument } from "@/components/DocumentDetail";
import { appPrompt } from "@/lib/app-dialogs";
import { useMyAccess } from "@/hooks/use-my-access";
import { useEmployees, useHrCompanyContext } from "@/hooks/use-hr-data";
import { useCancelHrExitSettlement, useHrExitPreview, useHrExitSettlements, usePrepareHrExitSettlement } from "@/hooks/use-hr-exit";
import { blockingIssue, parseAmount, settlementDocument, settlementState, settlementTotal, workCertificateDocument } from "@/lib/hr-exit";
import { formatNumber } from "@/lib/locale-format";

import { tr } from "@/i18n";
const money = (n: number | null | undefined, currency?: string | null) =>
  n == null ? "—" : `${formatNumber(Number(n), { maximumFractionDigits: 2 })} ${currency ?? ""}`.trim();

/** MVP-15 : solde de tout compte d'un salarié sorti, préparé dans la dernière paie (cycle brouillon). */
export function PayrollExitSettlementPanel({ runId, status }: { runId: string; status: string }) {
  const { data: access } = useMyAccess();
  const perms = access?.permissions ?? [];
  const canPrepare = status === "draft" && perms.includes("hr.create_payroll_run") && perms.includes("hr.view_sensitive");
  const employees = useEmployees();
  const company = useHrCompanyContext();
  const settlements = useHrExitSettlements(runId);
  const prepare = usePrepareHrExitSettlement();
  const cancel = useCancelHrExitSettlement();
  const [employeeId, setEmployeeId] = useState("");
  const [severance, setSeverance] = useState("");
  const [reason, setReason] = useState("");
  const preview = useHrExitPreview(canPrepare ? runId : "", employeeId);
  const departed = (employees.data ?? []).filter((e) => {
    const row = e as unknown as { status?: string; end_date?: string | null };
    return row.status === "terminated" || !!row.end_date;
  });
  // Vide = montant calculé par les règles ; un autre montant est une dérogation tracée avec le motif.
  const typed = severance.trim() !== "";
  const severanceAmount = typed ? parseAmount(severance) : null;
  const computedSeverance = Number(preview.data?.severance_amount ?? 0);
  const overriding = typed && severanceAmount != null && severanceAmount !== computedSeverance;
  const blocking = blockingIssue(preview.data);
  const total = Number(preview.data?.leave_amount ?? 0) + (typed ? (severanceAmount ?? 0) : computedSeverance);
  const companyName = company.data?.legal_name || company.data?.name || "";
  const print = async (doc: Parameters<typeof exportDocument>[1]) => { await exportDocument("pdf", doc); };

  return <section className="mt-4 space-y-3 rounded-lg border border-border p-3" aria-labelledby="exit-settlement-title">
    <div><h3 id="exit-settlement-title" className="text-sm font-semibold">{tr("hr:payroll_exit_settlement_panel.solde_de_tout_compte")}</h3>
      <p className="text-xs text-muted-foreground">{tr("hr:payroll_exit_settlement_panel.pour_un_salarie_dont_la_fin")}</p></div>
    {canPrepare && <div className="grid gap-2 md:grid-cols-4">
      <div className="space-y-1 md:col-span-2"><Label htmlFor="exit-employee">{tr("hr:payroll_exit_settlement_panel.salarie_sorti")}</Label>
        <select id="exit-employee" value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}
          className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm">
          <option value="">{tr("hr:payroll_exit_settlement_panel.choisir_un_salarie")}</option>
          {departed.map((e) => <option key={e.id} value={e.id}>{e.matricule} · {e.first_name} {e.last_name}</option>)}
        </select></div>
      <div className="space-y-1"><Label htmlFor="exit-severance">{tr("hr:payroll_exit_settlement_panel.indemnite_de_depart_vide_montant_calcule")}</Label>
        <Input id="exit-severance" inputMode="decimal" value={severance} placeholder={money(computedSeverance)} aria-invalid={typed && severanceAmount == null}
          onChange={(e) => setSeverance(e.target.value)} /></div>
      <div className="space-y-1"><Label htmlFor="exit-reason">{tr("hr:payroll_exit_settlement_panel.motif")}</Label>
        <Input id="exit-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder={tr("hr:payroll_exit_settlement_panel.fin_de_contrat_demission")} /></div>
    </div>}
    {canPrepare && employeeId && preview.data && <div className="space-y-1 rounded border border-border bg-muted/30 p-2 text-xs" data-testid="exit-preview">
      <p>{tr("hr:payroll_exit_settlement_panel.fin_d_emploi")}{" "}<strong>{preview.data.exit_date ?? tr("hr:payroll_exit_settlement_panel.non_approuvee")}</strong>{" "}{tr("hr:payroll_exit_settlement_panel.salaire_de_base")}{" "}{money(preview.data.base_salary, preview.data.currency)}
        {preview.data.daily_rate != null && <>{" "}{tr("hr:payroll_exit_settlement_panel.taux_journalier")}{" "}{money(preview.data.daily_rate, preview.data.currency)}{` (÷ ${preview.data.daily_divisor})`}</>}</p>
      {preview.data.leave.map((l) => <p key={l.type_id}>{l.label} : {l.days}{" "}{tr("hr:payroll_exit_settlement_panel.j_restant_s")}</p>)}
      <p>{tr("hr:payroll_exit_settlement_panel.indemnite_de_conges_non_pris")}{" "}<strong>{money(preview.data.leave_amount, preview.data.currency)}</strong>
        {preview.data.leave_method === "best_of_tenth" && <>{" "}{tr("hr:payroll_exit_settlement_panel.maintien")}{" "}{money(preview.data.leave_daily_amount, preview.data.currency)}{tr("hr:payroll_exit_settlement_panel.dixieme")}{" "}{money(preview.data.leave_tenth_amount, preview.data.currency)}
          {" "}{tr("hr:payroll_exit_settlement_panel.retenu")}{" "}{preview.data.leave_method_used === "tenth" ? tr("hr:payroll_exit_settlement_panel.dixieme_2") : "maintien"})</>}</p>
      {preview.data.severance_years != null && <p>{tr("hr:payroll_exit_settlement_panel.anciennete")}{" "}{formatNumber(Number(preview.data.severance_years), { maximumFractionDigits: 2 })}{" "}{preview.data.severance_seniority != null && Number(preview.data.severance_seniority) !== Number(preview.data.severance_years) && <>{" "}{tr("hr:payroll_exit_settlement_panel.anciennete_reelle", { v: formatNumber(Number(preview.data.severance_seniority), { maximumFractionDigits: 2 }) })}</>}{" "}{tr("hr:payroll_exit_settlement_panel.an_s_assiette")}{" "}{money(preview.data.severance_base, preview.data.currency)}
        {preview.data.severance_detail.map((b, i) => <span key={i}>{tr("hr:payroll_exit_settlement_panel.tranche_detail", { from: b.from_years, to: b.to_years ?? "+", rate: b.rate_pct, amount: money(b.amount, preview.data.currency) })}</span>)}</p>}
      <p>{tr("hr:payroll_exit_settlement_panel.indemnite_de_depart_calculee")}{" "}<strong>{money(computedSeverance, preview.data.currency)}</strong>{" "}{tr("hr:payroll_exit_settlement_panel.total_des_elements_de_sortie")}{" "}<strong>{money(total, preview.data.currency)}</strong></p>
      {overriding && <p className="text-warning">{tr("hr:payroll_exit_settlement_panel.montant_saisi_different_du_calcul_deroga")}</p>}
      {preview.data.rules_reference && <p className="text-muted-foreground">{tr("hr:payroll_exit_settlement_panel.regles")}{" "}{preview.data.rules_reference}</p>}
      {preview.data.issues.map((i) => <p key={i.code} role={i.blocking ? "alert" : undefined} className={i.blocking ? "text-destructive" : "text-warning"}>{i.message}</p>)}
    </div>}
    {canPrepare && <Button size="sm" disabled={!employeeId || !!blocking || (typed && severanceAmount == null) || total <= 0 || reason.trim().length < 3 || prepare.isPending}
      onClick={() => prepare.mutate({ run_id: runId, employee_id: employeeId, severance_amount: typed ? severanceAmount : null, reason: reason.trim() },
        { onSuccess: () => { setEmployeeId(""); setSeverance(""); setReason(""); } })}>{tr("hr:payroll_exit_settlement_panel.preparer_le_solde_de_tout_compte")}</Button>}
    {settlements.isError && <p role="alert" className="text-xs text-destructive">{tr("hr:payroll_exit_settlement_panel.lecture_des_soldes_de_tout_compte")}</p>}
    {!!settlements.data?.length && <Table aria-label={tr("hr:payroll_exit_settlement_panel.tableau")}>
      <TableHeader><TableRow><TableHead>{tr("hr:payroll_exit_settlement_panel.salarie")}</TableHead><TableHead>{tr("hr:payroll_exit_settlement_panel.fin_d_emploi_2")}</TableHead><TableHead className="text-right">{tr("hr:payroll_exit_settlement_panel.conges")}</TableHead>
        <TableHead className="text-right">{tr("hr:payroll_exit_settlement_panel.indemnite_de_depart")}</TableHead><TableHead className="text-right">{tr("hr:payroll_exit_settlement_panel.total")}</TableHead><TableHead>{tr("hr:payroll_exit_settlement_panel.etat")}</TableHead><TableHead /></TableRow></TableHeader>
      <TableBody>{settlements.data.map((s) => {
        const state = settlementState(s);
        return <TableRow key={s.id}>
          <TableCell>{s.matricule} · {s.employee_name}</TableCell><TableCell>{s.exit_date}</TableCell>
          <TableCell className="text-right">{money(s.leave_amount, s.currency)} ({s.leave_days}{" "}{tr("hr:payroll_exit_settlement_panel.j")}</TableCell>
          <TableCell className="text-right">{money(s.severance_amount, s.currency)}{s.severance_overridden && <span className="block text-xs text-warning">{tr("hr:payroll_exit_settlement_panel.derogation_calcul")}{" "}{money(s.severance_computed, s.currency)})</span>}</TableCell>
          <TableCell className="text-right">{money(settlementTotal(s), s.currency)}</TableCell>
          <TableCell><Badge variant={state.final ? "default" : "outline"}>{state.label}</Badge></TableCell>
          <TableCell className="space-x-1 whitespace-nowrap text-right">
            {s.status === "prepared" && <Button size="sm" variant="outline" onClick={() => void print(settlementDocument(s))}>{tr("hr:payroll_exit_settlement_panel.recu_pour_solde")}</Button>}
            {s.status === "prepared" && <Button size="sm" variant="outline" onClick={() => void print(workCertificateDocument(s, companyName))}>{tr("hr:payroll_exit_settlement_panel.certificat_de_travail")}</Button>}
            {canPrepare && s.status === "prepared" && <Button size="sm" variant="ghost" disabled={cancel.isPending} onClick={async () => {
              const why = await appPrompt(tr("hr:payroll_exit_settlement_panel.motif_de_l_annulation_du_solde"));
              if (why && why.trim().length >= 3) cancel.mutate({ id: s.id, reason: why.trim() });
            }}>{tr("hr:payroll_exit_settlement_panel.annuler")}</Button>}
          </TableCell>
        </TableRow>;
      })}</TableBody>
    </Table>}
  </section>;
}
