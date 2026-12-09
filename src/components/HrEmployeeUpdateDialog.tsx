import { useMemo, useState } from "react";
import Papa from "papaparse";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useEmployees, useHrMovementReferences, useMyHrRoles, useImportHrEmployeeUpdates, useSimulateHrEmployeeUpdates, type HrImportReportLine } from "@/hooks/use-hr-data";
import { markDuplicateHrEmployeeUpdates, normalizeHrEmployeeUpdateRow, type HrEmployeeUpdate } from "@/lib/hr-employee-import";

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
      if (!result.meta.fields?.length) { setRows([]); setError("Le CSV doit contenir une ligne d'en-têtes."); return; }
      if (result.data.length > MAX_ROWS) { setRows([]); setError(`Le fichier dépasse ${MAX_ROWS} lignes.`); return; }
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
      <DialogHeader><DialogTitle>Mettre à jour les salariés par matricule</DialogTitle></DialogHeader>
      <div className="space-y-3 text-sm">
        <p className="text-muted-foreground">Prénom, nom, courriel et téléphone sont corrigés directement. Une colonne absente reste inchangée; une cellule vide efface courriel ou téléphone. Pour un changement d'emploi ou de salaire, renseignez movement_type, effective_date, reason_code et reason ainsi que les valeurs proposées. Utilisez les codes ou libellés actifs du référentiel. La confirmation soumet un mouvement en attente qu'une autre personne doit approuver.</p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="outline" onClick={() => downloadTemplate()}>Modèle CSV identité</Button>
          <Button type="button" size="sm" variant="outline" onClick={() => downloadTemplate(true)}>Modèle CSV mouvements</Button>
          <label className="inline-flex cursor-pointer items-center rounded-md border px-3 py-2 text-xs focus-within:ring-2 focus-within:ring-ring">
            Choisir un CSV<Input className="sr-only" type="file" accept=".csv,text/csv" aria-label="Fichier de mise à jour CSV" onChange={(event) => { const file = event.currentTarget.files?.[0]; if (file) parse(file); event.currentTarget.value = ""; }} />
          </label>
        </div>
        {fileName && <p className="text-xs text-muted-foreground">{fileName} · {valid.length} lignes prêtes · {checked.length - valid.length} à corriger</p>}
        {error && <p role="alert" className="text-destructive">{error}</p>}
        {checked.length > 0 && <div className="max-h-80 overflow-auto rounded border">
          <Table aria-label="Prévisualisation des mises à jour RH"><TableHeader><TableRow><TableHead>Ligne</TableHead><TableHead>Matricule</TableHead><TableHead>Champs modifiés</TableHead><TableHead>Contrôle</TableHead></TableRow></TableHeader>
            <TableBody>{checked.map((row) => { const rank = valid.findIndex((item) => item.line === row.line) + 1; const result = currentSimulation?.result.find((item) => item.line === rank); return <TableRow key={row.line}>
              <TableCell>{row.line}</TableCell><TableCell className="font-mono">{row.matricule || "—"}</TableCell>
              <TableCell>{Object.entries(row.fields).map(([field, value]) => `${field}: ${value ?? "(effacer)"}`).join(" · ") || "—"}
                {row.movement && <p className="text-muted-foreground">Mouvement à approuver : {row.movement.movement_type} · {row.movement.effective_date} · {Object.entries(row.movement.after_values).map(([field, value]) => `${field}: ${value}`).join(" · ")}</p>}
              </TableCell>
              <TableCell className={row.errors.length || result?.status === "error" ? "text-destructive" : ""}>{row.errors.join(" · ") || result?.message || result?.status || "À simuler"}</TableCell>
            </TableRow>; })}</TableBody>
          </Table>
        </div>}
        {currentSimulation && <p role="status">Simulation serveur : {currentSimulation.result.length - simulatedErrorCount} acceptée(s), {simulatedErrorCount} refusée(s). Aucune donnée n'a encore été modifiée.</p>}
        {valid.some((row) => row.movement) && (!permissions.canCreateEmployeeMovement || !permissions.canViewSensitive) && <p role="alert" className="text-destructive">La proposition de mouvements exige les droits de création de mouvements RH et de lecture des données sensibles.</p>}
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Fermer</Button>
        <Button type="button" variant="outline" disabled={!canUpdate || blocked || employees.isLoading || !valid.length || simulate.isPending || apply.isPending} onClick={simulateRows}>{simulate.isPending ? "Simulation…" : "Simuler"}</Button>
        <Button type="button" disabled={!canUpdate || blocked || !currentSimulation || simulatedErrorCount > 0 || apply.isPending || simulate.isPending} onClick={() => apply.mutate({ simulation_id: currentSimulation!.id,
          rows: valid.map(({ matricule, fields, movement }) => ({ matricule, ...(movement ? { movement } : {}), fields: Object.fromEntries(Object.entries(fields).map(([field, value]) => [field, value ?? null])) })) },
          { onSuccess: () => { reset(); onOpenChange(false); } })}>{apply.isPending ? "Mise à jour…" : `Appliquer ${valid.length} mise(s) à jour`}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
