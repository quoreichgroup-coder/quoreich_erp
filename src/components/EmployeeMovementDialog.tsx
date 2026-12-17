import { useId, useMemo, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useCreateEmployeeMovement, useDecideEmployeeMovement, useEmployeeMovements, useHrMovementReferences, type Employee, type EmployeeMovement } from "@/hooks/use-hr-data";
import { dateFr } from "@/lib/document-pdf";
import { Attachments } from "@/components/Attachments";

import { tr } from "@/i18n";
import { formatNumber } from "@/lib/locale-format";
const MOVEMENT_STATUS: Record<string, string> = { get pending() { return tr("hr:employee_movement_dialog.en_attente_d_approbation"); }, get approved() { return tr("hr:employee_movement_dialog.approuve"); }, get rejected() { return tr("hr:employee_movement_dialog.rejete"); } };
const FIELD_LABELS: Record<string, string> = {
  get base_salary() { return tr("hr:employee_movement_dialog.salaire_de_base"); }, get job_title() { return tr("hr:employee_movement_dialog.poste"); }, get department() { return tr("hr:employee_movement_dialog.service"); }, get contract_type() { return tr("hr:employee_movement_dialog.contrat"); }, status: "Statut",
  get payroll_category() { return tr("hr:employee_movement_dialog.categorie_de_paie"); }, get tax_dependents() { return tr("hr:employee_movement_dialog.charges_de_famille"); }, currency: "Devise", get hire_date() { return tr("hr:employee_movement_dialog.date_d_embauche"); }, get end_date() { return tr("hr:employee_movement_dialog.date_de_sortie"); },
};
const EMPLOYEE_STATUS: Record<string, string> = { get active() { return tr("hr:employee_movement_dialog.actif"); }, get inactive() { return tr("hr:employee_movement_dialog.inactif"); }, get suspended() { return tr("hr:employee_movement_dialog.suspendu"); }, get terminated() { return tr("hr:employee_movement_dialog.sorti"); } };
type LabelOf = (kind: string, code: unknown) => string;

type Props = {
  employee: Employee | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  canCreate: boolean;
  canApprove: boolean;
  canViewHistory: boolean;
};

export function EmployeeMovementDialog({ employee, open, onOpenChange, canCreate, canApprove, canViewHistory }: Props) {
  const designFieldId = useId();
  const employeeId = employee?.id ?? null;
  const history = useEmployeeMovements(employeeId, canViewHistory || canApprove);
  const references = useHrMovementReferences(false);
  const create = useCreateEmployeeMovement();
  const decide = useDecideEmployeeMovement();
  // Libellés du référentiel de la société : l'historique affiche « Promotion », pas le code « promotion ».
  const labelOf: LabelOf = (kind, code) => {
    if (code === null || code === undefined || code === "") return "—";
    const ref = (references.data ?? []).find((x) => x.kind === kind && x.code === String(code));
    return ref?.label ?? String(code);
  };
  const [movementType, setMovementType] = useState("");
  const [effectiveDate, setEffectiveDate] = useState(new Date().toISOString().slice(0, 10));
  const selectedType = (references.data ?? []).find(r => r.kind === "movement_type" && r.code === movementType);
  const statusOptions = selectedType?.bulk_action_field === "status" ? selectedType.bulk_action_options ?? [] : [];
  const referenceOptions = (kind: string) => (references.data ?? []).filter(r => r.kind === kind && r.active).map(r => ({value:r.code,label:r.label}));
  const [reasonCode, setReasonCode] = useState("");
  const [reason, setReason] = useState("");
  const [salary, setSalary] = useState("");
  const [department, setDepartment] = useState("");
  const [jobTitle, setJobTitle] = useState("");
  const [contractType, setContractType] = useState("");
  const [status, setStatus] = useState("");
  const [payrollCategory, setPayrollCategory] = useState("");
  const [dependents, setDependents] = useState("");
  const [endDate, setEndDate] = useState("");
  const [clearEndDate, setClearEndDate] = useState(false);
  const [decisionReason, setDecisionReason] = useState("");
  const hasValues = !!(salary.trim() || department.trim() || jobTitle.trim() || contractType.trim() || status.trim()
    || payrollCategory || dependents.trim() || endDate || clearEndDate);

  const pending = useMemo(() => (history.data ?? []).filter((movement) => movement.status === "pending"), [history.data]);
  const submit = async () => {
    if (!employeeId) return;
    const afterValues: Record<string, unknown> = {};
    if (salary.trim()) afterValues.base_salary = Number(salary);
    if (department.trim()) afterValues.department = department.trim();
    if (jobTitle.trim()) afterValues.job_title = jobTitle.trim();
    if (contractType.trim()) afterValues.contract_type = contractType.trim();
    if (status.trim()) afterValues.status = status.trim();
    if (payrollCategory) afterValues.payroll_category = payrollCategory;
    if (dependents.trim()) afterValues.tax_dependents = Number(dependents);
    if (clearEndDate) afterValues.end_date = null;
    else if (endDate) afterValues.end_date = endDate;
    if (!Object.keys(afterValues).length) return;
    await create.mutateAsync({
      employeeId,
      movement_type: movementType.trim(),
      effective_date: effectiveDate,
      reason_code: reasonCode.trim(),
      reason: reason.trim(),
      after_values: afterValues,
    });
    setMovementType(""); setReasonCode(""); setReason(""); setSalary("");
    setDepartment(""); setJobTitle(""); setContractType(""); setStatus(""); setPayrollCategory(""); setDependents(""); setEndDate(""); setClearEndDate(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{tr("hr:employee_movement_dialog.mouvements_rh")}{" "}{employee ? `${employee.first_name} ${employee.last_name}` : tr("hr:employee_movement_dialog.salarie")}</DialogTitle>
          <DialogDescription>{tr("hr:employee_movement_dialog.un_changement_d_emploi_de_remuneration")}</DialogDescription>
        </DialogHeader>

        {canCreate && employee && (
          <section className="rounded-md border p-3 space-y-3">
            <h3 className="text-sm font-medium">{tr("hr:employee_movement_dialog.soumettre_un_mouvement")}</h3>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1"><Label htmlFor={`${designFieldId}-0`} className="text-xs">{tr("hr:employee_movement_dialog.type_de_mouvement")}</Label><select id={`${designFieldId}-0`} className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm" value={movementType} onChange={(event) => { setMovementType(event.target.value); setStatus(""); }}><option value="">{tr("hr:employee_movement_dialog.choisir_un_type_configure")}</option>{(references.data ?? []).filter((ref) => ref.kind === "movement_type").map((ref) => <option key={ref.id} value={ref.code}>{ref.label}</option>)}</select></div>
              <Field label={tr("hr:employee_movement_dialog.date_d_effet")} value={effectiveDate} onChange={setEffectiveDate} type="date" />
              <div className="space-y-1"><Label htmlFor={`${designFieldId}-1`} className="text-xs">{tr("hr:employee_movement_dialog.motif_configure")}</Label><select id={`${designFieldId}-1`} className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm" value={reasonCode} onChange={(event) => setReasonCode(event.target.value)}><option value="">{tr("hr:employee_movement_dialog.choisir_un_motif_configure")}</option>{(references.data ?? []).filter((ref) => ref.kind === "reason_code").map((ref) => <option key={ref.id} value={ref.code}>{ref.label}</option>)}</select></div>
              <Field label={tr("hr:employee_movement_dialog.motif_detaille")} value={reason} onChange={setReason} placeholder={tr("hr:employee_movement_dialog.justification")} />
              <Field label={tr("hr:employee_movement_dialog.nouveau_salaire_currency", { currency: employee.currency })} value={salary} onChange={setSalary} type="number" />
              <ReferenceSelect label={tr("hr:employee_movement_dialog.nouveau_poste")} value={jobTitle} onChange={setJobTitle} options={referenceOptions("job_title")} />
              <ReferenceSelect label={tr("hr:employee_movement_dialog.nouveau_departement")} value={department} onChange={setDepartment} options={referenceOptions("department")} />
              <Field label={tr("hr:employee_movement_dialog.nouvelle_date_de_sortie")} value={endDate} onChange={(value) => { setEndDate(value); setClearEndDate(false); }} type="date" />
              {employee.end_date && <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={clearEndDate} onChange={(event) => { setClearEndDate(event.target.checked); if (event.target.checked) setEndDate(""); }} />{tr("hr:employee_movement_dialog.retirer_la_date_de_sortie")}</label>}
              <p className="text-xs text-muted-foreground">{tr("hr:employee_movement_dialog.date_de_sortie_enregistree")}{" "}{employee.end_date ? dateFr(employee.end_date) : "aucune"}{tr("hr:employee_movement_dialog.un_champ_vide_conserve_la_date")}</p>
              <ReferenceSelect label={tr("hr:employee_movement_dialog.nouveau_contrat")} value={contractType} onChange={setContractType} options={referenceOptions("contract_type")} />
              <ReferenceSelect label={tr("hr:employee_movement_dialog.nouveau_statut_facultatif")} value={status} onChange={setStatus} options={statusOptions} />
              <div className="space-y-1"><Label htmlFor="movement-payroll-category" className="text-xs">{tr("hr:employee_movement_dialog.nouvelle_categorie_de_paie")}</Label><select id="movement-payroll-category" className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm" value={payrollCategory} onChange={(event) => setPayrollCategory(event.target.value)}><option value="">{tr("hr:employee_movement_dialog.inchangee")}</option>{(references.data ?? []).filter((ref) => ref.kind === "payroll_category").map((ref) => <option key={ref.id} value={ref.code}>{ref.label}</option>)}</select></div>
              <Field label={tr("hr:employee_movement_dialog.charges_de_famille_nombre_pour_l")} value={dependents} onChange={setDependents} type="number" placeholder={employee.tax_dependents == null ? "" : tr("hr:employee_movement_dialog.actuel_tax_dependents", { tax_dependents: employee.tax_dependents })} />
            </div>
            <div className="flex justify-end flex-wrap">
              <Button size="sm" disabled={create.isPending || !movementType.trim() || !effectiveDate || !reasonCode.trim() || reason.trim().length < 3 || !hasValues}
                onClick={() => void submit()}>
                {create.isPending ? tr("hr:employee_movement_dialog.soumission") : tr("hr:employee_movement_dialog.soumettre_pour_approbation")}
              </Button>
            </div>
            {references.isError && <p role="alert" className="text-xs text-destructive">{tr("hr:employee_movement_dialog.les_types_et_motifs_rh_configures")}</p>}
            {!references.isLoading && !(references.data ?? []).some((ref) => ref.kind === "movement_type" && ref.active) && <p className="text-xs text-destructive">{tr("hr:employee_movement_dialog.aucun_type_de_mouvement_actif_demandez")}</p>}
          </section>
        )}

        {canApprove && pending.length > 0 && (
          <section className="rounded-md border p-3 space-y-2">
            <h3 className="text-sm font-medium">{tr("hr:employee_movement_dialog.a_approuver")}</h3>
            {pending.map((movement) => <MovementRow key={movement.id} movement={movement} labelOf={labelOf} canApprove
              decisionReason={decisionReason} onReasonChange={setDecisionReason}
              onDecide={(decision) => void decide.mutateAsync({ movementId: movement.id, employeeId: movement.employee_id, decision, reason: decisionReason })} />)}
          </section>
        )}

        {canViewHistory && (
          <section className="space-y-2">
            <h3 className="text-sm font-medium">{tr("hr:employee_movement_dialog.historique")}</h3>
            {history.isLoading && <p className="text-xs text-muted-foreground">{tr("hr:employee_movement_dialog.chargement_de_l_historique")}</p>}
            {history.isError && <p role="alert" className="text-xs text-destructive">{tr("hr:employee_movement_dialog.impossible_de_charger_l_historique_rh")}</p>}
            {(history.data ?? []).map((movement) => <MovementRow key={movement.id} movement={movement} labelOf={labelOf} />)}
            {!history.isLoading && !history.isError && !history.data?.length && <p className="text-xs text-muted-foreground">{tr("hr:employee_movement_dialog.aucun_mouvement_enregistre")}</p>}
          </section>
        )}

        <DialogFooter><Button variant="outline" onClick={() => onOpenChange(false)}>{tr("hr:employee_movement_dialog.fermer")}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function changeValue(key: string, value: unknown, labelOf: LabelOf): string {
  if (key === "status") return EMPLOYEE_STATUS[String(value)] ?? String(value ?? "—");
  if (key === "hire_date" || key === "end_date") return value ? dateFr(String(value)) : "—";
  if (key === "base_salary" && value !== null && value !== undefined && value !== "") return formatNumber(Number(value));
  if (["job_title", "department", "contract_type", "payroll_category"].includes(key)) return labelOf(key, value);
  return value === null || value === undefined || value === "" ? "—" : String(value);
}

function MovementRow({ movement, labelOf, canApprove = false, decisionReason, onReasonChange, onDecide }: {
  movement: EmployeeMovement; labelOf: LabelOf; canApprove?: boolean; decisionReason?: string;
  onReasonChange?: (value: string) => void; onDecide?: (decision: "approve" | "reject") => void;
}) {
  const [files, setFiles] = useState(false);
  const before = (movement.before_values ?? {}) as Record<string, unknown>;
  const after = (movement.after_values ?? {}) as Record<string, unknown>;
  return (
    <article className="rounded border p-3 text-xs space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong>{labelOf("movement_type", movement.movement_type)}{" "}{tr("hr:employee_movement_dialog.effet_le")}{" "}{dateFr(movement.effective_date)}</strong>
        <span>{MOVEMENT_STATUS[movement.status] ?? movement.status}</span>
      </div>
      <p>{labelOf("reason_code", movement.reason_code)} : {movement.reason}</p>
      <dl aria-label={tr("hr:employee_movement_dialog.changements_du_mouvement")} className="grid gap-x-3 gap-y-0.5 sm:grid-cols-[auto_1fr]">
        {Object.keys(after).map((key) => <div key={key} className="contents">
          <dt className="text-muted-foreground">{FIELD_LABELS[key] ?? key}</dt>
          <dd className="break-words">{key in before ? `${changeValue(key, before[key], labelOf)} → ` : ""}{changeValue(key, after[key], labelOf)}</dd>
        </div>)}
      </dl>
      {movement.decision_reason && <p>{tr("hr:employee_movement_dialog.decision")}{" "}{movement.decision_reason}</p>}
      {canApprove && onDecide && (
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-[200px] flex-1"><Field label={tr("hr:employee_movement_dialog.motif_de_decision_requis_pour_un")} value={decisionReason ?? ""} onChange={onReasonChange ?? (() => {})} /></div>
          <Button size="sm" disabled={!onDecide} onClick={() => onDecide("approve")}>{tr("hr:employee_movement_dialog.approuver")}</Button>
          <Button size="sm" variant="destructive" disabled={!decisionReason?.trim()} onClick={() => onDecide("reject")}>{tr("hr:employee_movement_dialog.rejeter")}</Button>
        </div>
      )}
      <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" aria-expanded={files} onClick={() => setFiles((v) => !v)}>
        {files ? tr("hr:employee_movement_dialog.masquer_les_pieces_jointes") : tr("hr:employee_movement_dialog.pieces_jointes")}</Button>
      {files && <Attachments docType="employee_movement" docId={movement.id} compact />}
    </article>
  );
}

function Field({ label, value, onChange, type = "text", placeholder }: {
  label: string; value: string; onChange: (value: string) => void; type?: string; placeholder?: string;
}) {
  const designFieldId1 = useId();
  return <div className="space-y-1"><Label htmlFor={`${designFieldId1}-2`} className="text-xs">{label}</Label><Input id={`${designFieldId1}-2`} type={type} value={value} placeholder={placeholder} onChange={(event) => onChange(event.target.value)} /></div>;
}

function ReferenceSelect({label,value,onChange,options}:{label:string;value:string;onChange:(value:string)=>void;options:{value:string;label:string}[]}){
 const id=useId();
 return <div className="space-y-1"><Label htmlFor={id} className="text-xs">{label}</Label>
  <select id={id} value={value} disabled={!options.length} onChange={e=>onChange(e.target.value)} className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm disabled:opacity-70">
    <option value="">{tr("hr:employee_movement_dialog.inchange")}</option>{options.map(o=><option key={o.value} value={o.value}>{o.label}</option>)}
  </select>
  {!options.length&&<p className="text-xs text-muted-foreground">{tr("hr:employee_movement_dialog.aucun_choix_configure_pour_ce_champ")}</p>}
 </div>;
}
