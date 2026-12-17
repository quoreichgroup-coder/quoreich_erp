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
    <div><h3 id="exit-settlement-title" className="text-sm font-semibold">Solde de tout compte</h3>
      <p className="text-xs text-muted-foreground">Pour un salarié dont la fin d’emploi approuvée tombe dans cette période. Les montants deviennent des variables de paie, à approuver par une autre personne.</p></div>
    {canPrepare && <div className="grid gap-2 md:grid-cols-4">
      <div className="space-y-1 md:col-span-2"><Label htmlFor="exit-employee">Salarié sorti</Label>
        <select id="exit-employee" value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}
          className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm">
          <option value="">Choisir un salarié…</option>
          {departed.map((e) => <option key={e.id} value={e.id}>{e.matricule} · {e.first_name} {e.last_name}</option>)}
        </select></div>
      <div className="space-y-1"><Label htmlFor="exit-severance">Indemnité de départ (vide = montant calculé)</Label>
        <Input id="exit-severance" inputMode="decimal" value={severance} placeholder={money(computedSeverance)} aria-invalid={typed && severanceAmount == null}
          onChange={(e) => setSeverance(e.target.value)} /></div>
      <div className="space-y-1"><Label htmlFor="exit-reason">Motif</Label>
        <Input id="exit-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Fin de contrat, démission…" /></div>
    </div>}
    {canPrepare && employeeId && preview.data && <div className="space-y-1 rounded border border-border bg-muted/30 p-2 text-xs" data-testid="exit-preview">
      <p>Fin d’emploi : <strong>{preview.data.exit_date ?? "non approuvée"}</strong> · Salaire de base : {money(preview.data.base_salary, preview.data.currency)}
        {preview.data.daily_rate != null && <> · Taux journalier : {money(preview.data.daily_rate, preview.data.currency)} (÷ {preview.data.daily_divisor})</>}</p>
      {preview.data.leave.map((l) => <p key={l.type_id}>{l.label} : {l.days} j restant(s)</p>)}
      <p>Indemnité de congés non pris : <strong>{money(preview.data.leave_amount, preview.data.currency)}</strong>
        {preview.data.leave_method === "best_of_tenth" && <> · maintien {money(preview.data.leave_daily_amount, preview.data.currency)}, dixième {money(preview.data.leave_tenth_amount, preview.data.currency)}
          {" "}(retenu : {preview.data.leave_method_used === "tenth" ? "dixième" : "maintien"})</>}</p>
      {preview.data.severance_years != null && <p>Ancienneté : {formatNumber(Number(preview.data.severance_years), { maximumFractionDigits: 2 })} an(s)
        · Assiette : {money(preview.data.severance_base, preview.data.currency)}
        {preview.data.severance_detail.map((b, i) => <span key={i}> · {b.from_years}–{b.to_years ?? "+"} ans à {b.rate_pct} % : {money(b.amount, preview.data.currency)}</span>)}</p>}
      <p>Indemnité de départ calculée : <strong>{money(computedSeverance, preview.data.currency)}</strong> · Total des éléments de sortie : <strong>{money(total, preview.data.currency)}</strong></p>
      {overriding && <p className="text-warning">Montant saisi différent du calcul : dérogation enregistrée avec le motif.</p>}
      {preview.data.rules_reference && <p className="text-muted-foreground">Règles : {preview.data.rules_reference}</p>}
      {preview.data.issues.map((i) => <p key={i.code} role={i.blocking ? "alert" : undefined} className={i.blocking ? "text-destructive" : "text-warning"}>{i.message}</p>)}
    </div>}
    {canPrepare && <Button size="sm" disabled={!employeeId || !!blocking || (typed && severanceAmount == null) || total <= 0 || reason.trim().length < 3 || prepare.isPending}
      onClick={() => prepare.mutate({ run_id: runId, employee_id: employeeId, severance_amount: typed ? severanceAmount : null, reason: reason.trim() },
        { onSuccess: () => { setEmployeeId(""); setSeverance(""); setReason(""); } })}>Préparer le solde de tout compte</Button>}
    {settlements.isError && <p role="alert" className="text-xs text-destructive">Lecture des soldes de tout compte impossible.</p>}
    {!!settlements.data?.length && <Table>
      <TableHeader><TableRow><TableHead>Salarié</TableHead><TableHead>Fin d’emploi</TableHead><TableHead className="text-right">Congés</TableHead>
        <TableHead className="text-right">Indemnité de départ</TableHead><TableHead className="text-right">Total</TableHead><TableHead>État</TableHead><TableHead /></TableRow></TableHeader>
      <TableBody>{settlements.data.map((s) => {
        const state = settlementState(s);
        return <TableRow key={s.id}>
          <TableCell>{s.matricule} · {s.employee_name}</TableCell><TableCell>{s.exit_date}</TableCell>
          <TableCell className="text-right">{money(s.leave_amount, s.currency)} ({s.leave_days} j)</TableCell>
          <TableCell className="text-right">{money(s.severance_amount, s.currency)}{s.severance_overridden && <span className="block text-xs text-warning">dérogation (calcul {money(s.severance_computed, s.currency)})</span>}</TableCell>
          <TableCell className="text-right">{money(settlementTotal(s), s.currency)}</TableCell>
          <TableCell><Badge variant={state.final ? "default" : "outline"}>{state.label}</Badge></TableCell>
          <TableCell className="space-x-1 whitespace-nowrap text-right">
            {s.status === "prepared" && <Button size="sm" variant="outline" onClick={() => void print(settlementDocument(s))}>Reçu pour solde</Button>}
            {s.status === "prepared" && <Button size="sm" variant="outline" onClick={() => void print(workCertificateDocument(s, companyName))}>Certificat de travail</Button>}
            {canPrepare && s.status === "prepared" && <Button size="sm" variant="ghost" disabled={cancel.isPending} onClick={async () => {
              const why = await appPrompt("Motif de l’annulation du solde de tout compte");
              if (why && why.trim().length >= 3) cancel.mutate({ id: s.id, reason: why.trim() });
            }}>Annuler</Button>}
          </TableCell>
        </TableRow>;
      })}</TableBody>
    </Table>}
  </section>;
}
