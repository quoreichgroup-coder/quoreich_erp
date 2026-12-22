import { useMemo, useState } from "react";
import Papa from "papaparse";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useEmployees, useHrMovementReferences, useMyHrRoles, useImportHrEmployeeUpdates, useSimulateHrEmployeeUpdates, type HrImportReportLine } from "@/hooks/use-hr-data";
import { markDuplicateHrEmployeeUpdates, normalizeHrEmployeeUpdateRow, type HrEmployeeUpdate } from "@/lib/hr-employee-import";

import { tr } from "@/i18n";
const MAX_ROWS = 1000;

export function HrEmployeeUpdateDialog({ open, onOpenChange, canUpdate }: { open: boolean; onOpenChange: (open: boolean) => void; canUpdate: boolean }) {
  const employees = useEmployees();
  const references = useHrMovementReferences(false);
  const permissions = useMyHrRoles();
  const simulate = useSimulateHrEmployeeUpdates();
  const apply = useImportHrEmployeeUpdates();
  const [rows, setRows] = useState<HrEmployeeUpdate[]>([]);
  const [fileName, setFileName] = useState("");
  const [error, setError] = useState("");
  const [simulation, setSimulation] = useState<{ key: string; id: string; result: HrImportReportLine[] } | null>(null);
  const checked = useMemo(() => markDuplicateHrEmployeeUpdates(rows), [rows]);
  const valid = checked.filter((row) => row.errors.length === 0);
  const key = JSON.stringify(valid.map(({ matricule, fields, movement }) => [matricule, fields, movement]));
  const currentSimulation = simulation?.key === key ? simulation : null;

  const reset = () => { setRows([]); setFileName(""); setError(""); setSimulation(null); };
  const parse = (file: File) => {
    setFileName(file.name); setError(""); setSimulation(null);
    Papa.parse<Record<string, string>>(file, { header: true, skipEmptyLines: true, complete: (result) => {
      if (!result.meta.fields?.length) { setRows([]); setError(tr("hr:hr_employee_update_dialog.le_csv_doit_contenir_une_ligne")); return; }
      if (result.data.length > MAX_ROWS) { setRows([]); setError(tr("hr:hr_employee_update_dialog.le_fichier_depasse_max_rows_lignes", { MAX_ROWS: MAX_ROWS })); return; }
      if (result.errors.length) { setRows([]); setError(result.errors.map((item) => item.message).join(" · ")); return; }
      setRows(result.data.map((row, index) => normalizeHrEmployeeUpdateRow(row, index + 2, employees.data ?? [], references.data ?? [])));
    } });
  };
  const downloadTemplate = (withMovement = false) => {
    const fields = withMovement ? ["matricule", "movement_type", "effective_date", "reason_code", "reason", "base_salary", "department", "job_title", "contract_type", "end_date", "payroll_category", "tax_dependents"] : ["matricule", "first_name", "last_name", "email", "phone"];
    const csv = Papa.unparse({ fields, data: [] });
    const url = URL.createObjectURL(new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a"); a.href = url; a.download = withMovement ? "modele-propositions-mouvements.csv" : "modele-mise-a-jour-salaries.csv"; a.click(); URL.revokeObjectURL(url);
  };
  const simulateRows = () => simulate.mutate({ file_name: fileName || null,
    rows: valid.map(({ matricule, fields, movement }) => ({ matricule, ...(movement ? { movement } : {}), fields: Object.fromEntries(Object.entries(fields).map(([field, value]) => [field, value ?? null])) })) },
    { onSuccess: (result) => setSimulation({ key, id: result.run_id, result: result.rows }) });
  const blocked = checked.length !== valid.length || (valid.some((row) => row.movement) && (references.isLoading || references.isError || !permissions.canCreateEmployeeMovement || !permissions.canViewSensitive));
  const simulatedErrorCount = currentSimulation?.result.filter((row) => row.status === "error").length ?? 0;

  return <Dialog open={open} onOpenChange={(next) => { if (!next) reset(); onOpenChange(next); }}>
    <DialogContent className="max-w-4xl max-h-[90dvh] overflow-y-auto">
      <DialogHeader><DialogTitle>{tr("hr:hr_employee_update_dialog.mettre_a_jour_les_salaries_par")}</DialogTitle></DialogHeader>
      <div className="space-y-3 text-sm">
        <p className="text-muted-foreground">{tr("hr:hr_employee_update_dialog.prenom_nom_courriel_et_telephone_sont")}</p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="outline" onClick={() => downloadTemplate()}>{tr("hr:hr_employee_update_dialog.modele_csv_identite")}</Button>
          <Button type="button" size="sm" variant="outline" onClick={() => downloadTemplate(true)}>{tr("hr:hr_employee_update_dialog.modele_csv_mouvements")}</Button>
          <label className="relative inline-flex cursor-pointer items-center rounded-md border px-3 py-2 text-xs focus-within:ring-2 focus-within:ring-ring">
            {tr("hr:hr_employee_update_dialog.choisir_un_csv")}<Input className="sr-only" type="file" accept=".csv,text/csv" aria-label={tr("hr:hr_employee_update_dialog.fichier_de_mise_a_jour_csv")} onChange={(event) => { const file = event.currentTarget.files?.[0]; if (file) parse(file); event.currentTarget.value = ""; }} />
          </label>
        </div>
        {fileName && <p className="text-xs text-muted-foreground">{fileName} · {valid.length}{" "}{tr("hr:hr_employee_update_dialog.lignes_pretes")}{" "}{checked.length - valid.length}{" "}{tr("hr:hr_employee_update_dialog.a_corriger")}</p>}
        {error && <p role="alert" className="text-destructive">{error}</p>}
        {checked.length > 0 && <div className="max-h-80 overflow-auto rounded border">
          <Table aria-label={tr("hr:hr_employee_update_dialog.previsualisation_des_mises_a_jour_rh")}><TableHeader><TableRow><TableHead>{tr("hr:hr_employee_update_dialog.ligne")}</TableHead><TableHead>{tr("hr:hr_employee_update_dialog.matricule")}</TableHead><TableHead>{tr("hr:hr_employee_update_dialog.champs_modifies")}</TableHead><TableHead>{tr("hr:hr_employee_update_dialog.controle")}</TableHead></TableRow></TableHeader>
            <TableBody>{checked.map((row) => { const rank = valid.findIndex((item) => item.line === row.line) + 1; const result = currentSimulation?.result.find((item) => item.line === rank); return <TableRow key={row.line}>
              <TableCell>{row.line}</TableCell><TableCell className="font-mono">{row.matricule || "—"}</TableCell>
              <TableCell>{Object.entries(row.fields).map(([field, value]) => `${field}: ${value ?? tr("hr:hr_employee_update_dialog.effacer")}`).join(" · ") || "—"}
                {row.movement && <p className="text-muted-foreground">{tr("hr:hr_employee_update_dialog.mouvement_a_approuver")}{" "}{row.movement.movement_type} · {row.movement.effective_date} · {Object.entries(row.movement.after_values).map(([field, value]) => `${field}: ${value}`).join(" · ")}</p>}
              </TableCell>
              <TableCell className={row.errors.length || result?.status === "error" ? "text-destructive" : ""}>{row.errors.join(" · ") || result?.message || result?.status || tr("hr:hr_employee_update_dialog.a_simuler")}</TableCell>
            </TableRow>; })}</TableBody>
          </Table>
        </div>}
        {currentSimulation && <p role="status">{tr("hr:hr_employee_update_dialog.simulation_serveur")}{" "}{currentSimulation.result.length - simulatedErrorCount}{" "}{tr("hr:hr_employee_update_dialog.acceptee_s")}{" "}{simulatedErrorCount}{" "}{tr("hr:hr_employee_update_dialog.refusee_s_aucune_donnee_n_a")}</p>}
        {valid.some((row) => row.movement) && (!permissions.canCreateEmployeeMovement || !permissions.canViewSensitive) && <p role="alert" className="text-destructive">{tr("hr:hr_employee_update_dialog.la_proposition_de_mouvements_exige_les")}</p>}
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>{tr("hr:hr_employee_update_dialog.fermer")}</Button>
        <Button type="button" variant="outline" disabled={!canUpdate || blocked || employees.isLoading || !valid.length || simulate.isPending || apply.isPending} onClick={simulateRows}>{simulate.isPending ? tr("hr:hr_employee_update_dialog.simulation") : tr("hr:hr_employee_update_dialog.simuler")}</Button>
        <Button type="button" disabled={!canUpdate || blocked || !currentSimulation || simulatedErrorCount > 0 || apply.isPending || simulate.isPending} onClick={() => apply.mutate({ simulation_id: currentSimulation!.id,
          rows: valid.map(({ matricule, fields, movement }) => ({ matricule, ...(movement ? { movement } : {}), fields: Object.fromEntries(Object.entries(fields).map(([field, value]) => [field, value ?? null])) })) },
          { onSuccess: () => { reset(); onOpenChange(false); } })}>{apply.isPending ? tr("hr:hr_employee_update_dialog.mise_a_jour") : tr("hr:hr_employee_update_dialog.appliquer_length_mise_s_a_jour", { length: valid.length })}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
