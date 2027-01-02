import { localIsoDate } from "@/lib/locale-format";
import { useId, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useCreateEmployeeMovementsBulk, useHrMovementReferences } from "@/hooks/use-hr-data";
import { getConfiguredBulkActions } from "@/lib/hr-bulk-actions";

import { tr } from "@/i18n";
export function HrEmployeeBulkMovementDialog({ open, onOpenChange, employeeIds }: { open: boolean; onOpenChange: (open: boolean) => void; employeeIds: string[] }) {
  const designFieldId = useId();
  const refs = useHrMovementReferences();
  const create = useCreateEmployeeMovementsBulk();
  const actions = useMemo(() => getConfiguredBulkActions(refs.data ?? []), [refs.data]);
  const [actionId, setActionId] = useState("");
  const [actionValue, setActionValue] = useState("");
  const [reasonCode, setReasonCode] = useState("");
  const [effectiveDate, setEffectiveDate] = useState(localIsoDate());
  const [reason, setReason] = useState("");
  const action = actions.find((item) => item.id === actionId);
  const reasonCodes = (refs.data ?? []).filter((item) => item.kind === "reason_code" && item.active);
  const submit = () => {
    if (!action || !actionValue || !reasonCode || reason.trim().length < 3 || employeeIds.length === 0) return;
    create.mutate({ employee_ids: employeeIds, movement_type: action.code, effective_date: effectiveDate, reason_code: reasonCode, reason: reason.trim(), action_value: actionValue }, { onSuccess: () => { onOpenChange(false); setReason(""); } });
  };
  return <Dialog open={open} onOpenChange={onOpenChange}><DialogContent className="max-w-lg"><DialogHeader><DialogTitle>{tr("hr:hr_employee_bulk_movement_dialog.soumettre_un_mouvement_groupe")}</DialogTitle></DialogHeader>
    {refs.isError && <p role="alert" className="text-sm text-destructive">{tr("hr:hr_employee_bulk_movement_dialog.impossible_de_charger_les_references_rh")}</p>}
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="space-y-1 sm:col-span-2"><Label htmlFor={`${designFieldId}-0`}>{tr("hr:hr_employee_bulk_movement_dialog.action_parametree")}</Label><select id={`${designFieldId}-0`} className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm" value={actionId} onChange={(event) => { setActionId(event.target.value); setActionValue(""); }}><option value="">{tr("hr:hr_employee_bulk_movement_dialog.choisir_une_action")}</option>{actions.map((item) => <option value={item.id} key={item.id}>{item.label} · {item.field}</option>)}</select></div>
      {action && <div className="space-y-1 sm:col-span-2"><Label htmlFor={`${designFieldId}-1`}>{action.label}</Label><select id={`${designFieldId}-1`} className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm" value={actionValue} onChange={(event) => setActionValue(event.target.value)}><option value="">{tr("hr:hr_employee_bulk_movement_dialog.choisir_une_valeur")}</option>{action.options.map((option) => <option value={option.value} key={option.value}>{option.label}</option>)}</select></div>}
      <div className="space-y-1"><Label htmlFor={`${designFieldId}-2`}>{tr("hr:hr_employee_bulk_movement_dialog.date_d_effet")}</Label><Input id={`${designFieldId}-2`} type="date" value={effectiveDate} onChange={(event) => setEffectiveDate(event.target.value)} /></div>
      <div className="space-y-1"><Label htmlFor={`${designFieldId}-3`}>{tr("hr:hr_employee_bulk_movement_dialog.motif_parametre")}</Label><select id={`${designFieldId}-3`} className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm" value={reasonCode} onChange={(event) => setReasonCode(event.target.value)}><option value="">{tr("hr:hr_employee_bulk_movement_dialog.choisir_un_motif")}</option>{reasonCodes.map((item) => <option value={item.code} key={item.id}>{item.label}</option>)}</select></div>
      <div className="space-y-1 sm:col-span-2"><Label htmlFor={`${designFieldId}-4`}>{tr("hr:hr_employee_bulk_movement_dialog.commentaire_obligatoire")}</Label><Input id={`${designFieldId}-4`} value={reason} maxLength={1000} onChange={(event) => setReason(event.target.value)} /></div>
    </div>
    <p className="text-xs text-muted-foreground">{employeeIds.length}{" "}{tr("hr:hr_employee_bulk_movement_dialog.salarie_s_selectionne_s_chaque_mouvement")}</p>
    <DialogFooter><Button variant="outline" onClick={() => onOpenChange(false)}>{tr("hr:hr_employee_bulk_movement_dialog.annuler")}</Button><Button disabled={!action || !actionValue || !reasonCode || reason.trim().length < 3 || !effectiveDate || create.isPending} onClick={submit}>{create.isPending ? tr("hr:hr_employee_bulk_movement_dialog.soumission") : tr("hr:hr_employee_bulk_movement_dialog.soumettre_les_mouvements")}</Button></DialogFooter>
  </DialogContent></Dialog>;
}
