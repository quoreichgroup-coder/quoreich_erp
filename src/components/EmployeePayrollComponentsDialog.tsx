import { Table, TableHeader, TableBody, TableHead, TableRow, TableCell } from "@/components/ui/table";
import { useId, useEffect, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { useHrEmployeePayrollComponents, useHrPayrollComponents, useSaveHrEmployeePayrollComponent } from "@/hooks/use-hr-data";
import { dateFr } from "@/lib/document-pdf";

import { tr } from "@/i18n";
import { formatNumber } from "@/lib/locale-format";
export function EmployeePayrollComponentsDialog({ employee, open, onOpenChange, canManage }: {
  employee: { id: string; first_name: string; last_name: string } | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  canManage: boolean;
}) {
  const designFieldId = useId();
  const [componentId, setComponentId] = useState("");
  const [amountOverride, setAmountOverride] = useState("");
  const [quantity, setQuantity] = useState("");
  const [effectiveFrom, setEffectiveFrom] = useState(new Date().toISOString().slice(0, 10));
  const [effectiveTo, setEffectiveTo] = useState("");
  const [active, setActive] = useState(true);
  const [editingAssignment, setEditingAssignment] = useState<string | null>(null);
  const { data: assignments = [], isLoading, isError, error, refetch } = useHrEmployeePayrollComponents(employee?.id ?? null, open);
  const { data: components = [] } = useHrPayrollComponents(false);
  const save = useSaveHrEmployeePayrollComponent();
  const selected = components.find((c) => c.id === componentId);
  const usesQuantity = selected?.calculation_method === "quantity_rate" || selected?.calculation_method === "formula";

  useEffect(() => {
    if (!open) {
      setComponentId(""); setAmountOverride(""); setEffectiveFrom(new Date().toISOString().slice(0, 10));
      setEffectiveTo(""); setActive(true); setEditingAssignment(null);
    }
  }, [open]);

  const submit = () => {
    if (!employee || !componentId || !effectiveFrom || (effectiveTo && effectiveTo < effectiveFrom)) return;
    save.mutate({
      employeeId: employee.id,
      input: { component_id: componentId, amount_override: amountOverride ? Number(amountOverride) : null,
        quantity: usesQuantity && quantity ? Number(quantity) : null,
        effective_from: effectiveFrom, effective_to: effectiveTo || null, active },
    }, { onSuccess: () => { setComponentId(""); setAmountOverride(""); setQuantity(""); setEffectiveTo(""); setActive(true); setEditingAssignment(null); } });
  };
  const editAssignment = (row: (typeof assignments)[number]) => {
    setEditingAssignment(row.id); setComponentId(row.component_id); setAmountOverride(row.amount_override == null ? "" : String(row.amount_override));
    setQuantity(row.quantity == null ? "" : String(row.quantity));
    setEffectiveFrom(row.effective_from); setEffectiveTo(row.effective_to ?? ""); setActive(row.active);
  };

  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="max-w-3xl">
      <DialogHeader><DialogTitle>{tr("hr:employee_payroll_components_dialog.rubriques_de_paie")}{" "}{employee?.first_name} {employee?.last_name}</DialogTitle>
        <DialogDescription>{tr("hr:employee_payroll_components_dialog.chaque_affectation_precise_sa_periode_so")}</DialogDescription></DialogHeader>
      {isError && <div role="alert" className="flex items-center justify-between gap-3 rounded border border-destructive/30 p-3 text-xs text-destructive flex-wrap"><span>{tr("hr:employee_payroll_components_dialog.chargement_impossible")}{error instanceof Error ? ` : ${error.message}` : "."}</span><Button size="sm" variant="outline" onClick={() => void refetch()}>{tr("hr:employee_payroll_components_dialog.reessayer")}</Button></div>}
      {canManage && <div className="grid gap-3 rounded-md border p-3 sm:grid-cols-2">
        <div className="space-y-1"><Label htmlFor={`${designFieldId}-0`} className="text-xs">{tr("hr:employee_payroll_components_dialog.rubrique_active")}</Label><select id={`${designFieldId}-0`} aria-label={tr("hr:employee_payroll_components_dialog.rubrique_active")} value={componentId} onChange={(e) => setComponentId(e.target.value)} className="h-8 w-full rounded-md border bg-background px-2 text-xs"><option value="">{tr("hr:employee_payroll_components_dialog.choisir")}</option>{components.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.label}</option>)}</select></div>
        <div className="space-y-1"><Label htmlFor="hr-payroll-override" className="text-xs">{tr("hr:employee_payroll_components_dialog.montant_de_remplacement_facultatif")}</Label><Input id="hr-payroll-override" type="number" min="0" step="0.01" value={amountOverride} onChange={(e) => setAmountOverride(e.target.value)} className="h-8 text-xs" /></div>
        {usesQuantity && <div className="space-y-1"><Label htmlFor="hr-payroll-quantity" className="text-xs">{tr("hr:employee_payroll_components_dialog.quantite_mensuelle_heures_jours_unites")}</Label><Input id="hr-payroll-quantity" type="number" min="0" step="0.01" value={quantity} onChange={(e) => setQuantity(e.target.value)} className="h-8 text-xs" /></div>}
        <div className="space-y-1"><Label htmlFor="hr-payroll-assignment-from" className="text-xs">{tr("hr:employee_payroll_components_dialog.date_d_effet")}</Label><Input id="hr-payroll-assignment-from" type="date" value={effectiveFrom} onChange={(e) => setEffectiveFrom(e.target.value)} className="h-8 text-xs" /></div>
        <div className="space-y-1"><Label htmlFor="hr-payroll-assignment-to" className="text-xs">{tr("hr:employee_payroll_components_dialog.fin_d_effet_facultatif")}</Label><Input id="hr-payroll-assignment-to" type="date" value={effectiveTo} onChange={(e) => setEffectiveTo(e.target.value)} className="h-8 text-xs" /></div>
        <div className="flex items-center gap-2 text-xs"><input id="hr-payroll-assignment-active" type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /><Label htmlFor="hr-payroll-assignment-active">{tr("hr:employee_payroll_components_dialog.affectation_active")}</Label></div>
        <DialogFooter className="sm:col-span-2"><Button disabled={!componentId || !effectiveFrom || !!(effectiveTo && effectiveTo < effectiveFrom) || (!!amountOverride && Number(amountOverride) < 0) || save.isPending || isError} onClick={submit}>{save.isPending ? tr("hr:employee_payroll_components_dialog.enregistrement") : editingAssignment ? tr("hr:employee_payroll_components_dialog.enregistrer_l_affectation") : tr("hr:employee_payroll_components_dialog.affecter_la_rubrique")}</Button>{editingAssignment && <Button type="button" variant="outline" disabled={save.isPending} onClick={() => { setEditingAssignment(null); setComponentId(""); setAmountOverride(""); setEffectiveTo(""); setActive(true); }}>{tr("hr:employee_payroll_components_dialog.annuler")}</Button>}</DialogFooter>
      </div>}
      <div className="max-h-64 overflow-auto rounded-md border">
        {isLoading ? <p className="p-4 text-xs text-muted-foreground">{tr("hr:employee_payroll_components_dialog.chargement")}</p> : <Table aria-label={tr("hr:employee_payroll_components_dialog.rubriques_affectees_au_salarie")} mobileColumns={[{ label: tr("hr:employee_payroll_components_dialog.rubrique"), kind: "primary" }, { label: tr("hr:employee_payroll_components_dialog.montant_applique") }, { label: tr("hr:employee_payroll_components_dialog.periode") }, { label: tr("hr:employee_payroll_components_dialog.statut") }, { label: tr("hr:employee_payroll_components_dialog.action"), kind: "actions" }]} className="w-full text-left text-xs md:min-w-[28rem]"><TableHeader><TableRow className="border-b text-muted-foreground"><TableHead className="h-auto p-2">{tr("hr:employee_payroll_components_dialog.rubrique")}</TableHead><TableHead className="h-auto p-2">{tr("hr:employee_payroll_components_dialog.montant_applique")}</TableHead><TableHead className="h-auto p-2">{tr("hr:employee_payroll_components_dialog.periode")}</TableHead><TableHead className="h-auto p-2">{tr("hr:employee_payroll_components_dialog.statut")}</TableHead>{canManage && <TableHead className="h-auto p-2">{tr("hr:employee_payroll_components_dialog.action")}</TableHead>}</TableRow></TableHeader><TableBody>
          {assignments.map((a) => <TableRow key={a.id} className="border-b"><TableCell className="p-2">{a.code} · {a.label}</TableCell><TableCell className="p-2">{formatNumber(a.amount)}{a.calculation_method === "percent_base" ? "%" : ""}</TableCell><TableCell className="p-2">{dateFr(a.effective_from)}{a.effective_to ? ` → ${dateFr(a.effective_to)}` : tr("hr:employee_payroll_components_dialog.sans_fin")}</TableCell><TableCell className="p-2"><Badge variant={a.active ? "default" : "outline"}>{a.active ? tr("hr:employee_payroll_components_dialog.active") : tr("hr:employee_payroll_components_dialog.inactive")}</Badge></TableCell>{canManage && <TableCell className="p-2"><Button type="button" size="sm" variant="outline" onClick={() => editAssignment(a)}>{tr("hr:employee_payroll_components_dialog.modifier")}</Button></TableCell>}</TableRow>)}
          {!assignments.length && <TableRow><TableCell colSpan={canManage ? 5 : 4} className="p-4 text-center text-muted-foreground">{tr("hr:employee_payroll_components_dialog.aucune_rubrique_affectee_a_ce_salarie")}</TableCell></TableRow>}
        </TableBody></Table>}
      </div>
      {!canManage && <p className="text-xs text-muted-foreground">{tr("hr:employee_payroll_components_dialog.lecture_seule_le_droit_configurer_les")}</p>}
    </DialogContent>
  </Dialog>;
}
