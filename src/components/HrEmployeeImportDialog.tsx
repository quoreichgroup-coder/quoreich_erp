import { Table, TableHeader, TableBody, TableHead, TableRow, TableCell } from "@/components/ui/table";
import { useMemo, useState } from "react";
import Papa from "papaparse";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useCreateHrReferences, useEmployees, useHrMovementReferences, useHrPayrollSettings, useHrImportRuns, useImportHrEmployees, useMyHrRoles, useSimulateHrEmployeeImport } from "@/hooks/use-hr-data";
import { markDuplicateHrEmployeeIdentifiers, markUnknownHrReferences, missingHrReferences, normalizeHrEmployeeRow, payrollCurrencyOf, simulationKey, simulationVerdicts } from "@/lib/hr-employee-import";
import { usePayrollRuleVersions } from "@/hooks/use-payroll-rules";

export function HrEmployeeImportDialog({ open, onOpenChange, canCreate }: { open: boolean; onOpenChange: (open: boolean) => void; canCreate: boolean }) {
  const [parsedRows, setRows] = useState<ReturnType<typeof normalizeHrEmployeeRow>[]>([]);
  const [error, setError] = useState("");
  const [filename, setFilename] = useState("");
  const employees = useEmployees();
  const importing = useImportHrEmployees();
  // Références inactives comprises : elles restent « inconnues » pour l'import, mais leurs codes ne sont jamais
  // réattribués (sinon l'upsert réactiverait et renommerait une référence retirée).
  const references = useHrMovementReferences(true);
  const payrollSettings = useHrPayrollSettings();
  const ruleVersions = usePayrollRuleVersions();
  // The database refuses the whole import at the first unknown reference: check the file against the same lists here.
  const rows = useMemo(() => markUnknownHrReferences(markDuplicateHrEmployeeIdentifiers(parsedRows, employees.data ?? []), references.data ?? []),
    [parsedRows, employees.data, references.data]);
  const missingCurrency = payrollSettings.isSuccess && ruleVersions.isSuccess
    && !payrollCurrencyOf(ruleVersions.data ?? [], payrollSettings.data?.currency_code);
  const missingRefs = useMemo(() => (references.isSuccess ? missingHrReferences(parsedRows, references.data ?? []) : []),
    [parsedRows, references.isSuccess, references.data]);
  const canManageReferences = useMyHrRoles().canManageMovementSettings;
  const createReferences = useCreateHrReferences();
  const checking = employees.isLoading || references.isLoading || payrollSettings.isLoading || ruleVersions.isLoading;
  const valid = useMemo(() => rows.filter((row) => row.errors.length === 0), [rows]);
  const invalid = useMemo(() => rows.filter((row) => row.errors.length > 0), [rows]);
  // V178 : verdict de la base pour le jeu exact de lignes simulé ; toute modification du jeu l'invalide.
  const simulating = useSimulateHrEmployeeImport();
  const runs = useHrImportRuns(open);
  const [simulated, setSimulated] = useState<{ key: string; verdicts: Map<number, { ok: boolean; message: string }>; refused: number; accepted: number } | null>(null);
  const currentKey = useMemo(() => simulationKey(valid), [valid]);
  const simulation = simulated?.key === currentKey ? simulated : null;
  const simulate = () => {
    const sent = valid;
    simulating.mutate({ rows: sent.map((row) => row.row), file_name: filename || null }, {
      onSuccess: (result) => setSimulated({ key: simulationKey(sent), verdicts: simulationVerdicts(sent, result.rows ?? []), refused: result.error_count, accepted: result.ok_count }),
    });
  };
  const reset = () => { setRows([]); setError(""); setFilename(""); setSimulated(null); };
  const parse = (file: File) => {
    setFilename(file.name); setError("");
    Papa.parse<Record<string, string>>(file, { header: true, skipEmptyLines: true, complete: (result) => {
      if (result.errors.length) setError(result.errors.map((item) => item.message).join(" · "));
      if (!result.meta.fields?.length) { setError("Le fichier CSV doit contenir une ligne d’en-têtes."); setRows([]); return; }
      const parsed = result.data.map((row, index) => normalizeHrEmployeeRow(row, index + 2));
      setRows(parsed);
    } });
  };
  const download = (onlyInvalid = false) => {
    const selected = onlyInvalid ? invalid : rows;
    const output = selected.map((item) => ({ ...item.row, ligne: item.line, erreurs: item.errors.join("; ") }));
    const csv = output.length ? Papa.unparse(output) : Papa.unparse({
      fields: ["matricule", "first_name", "last_name", "contract_type", "email", "phone", "job_title", "department", "hire_date"],
      data: [],
    });
    const url = URL.createObjectURL(new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" }));
    const anchor = document.createElement("a"); anchor.href = url; anchor.download = onlyInvalid ? "erreurs-import-rh.csv" : "modele-import-rh.csv"; anchor.click(); URL.revokeObjectURL(url);
  };
  return <Dialog open={open} onOpenChange={(value) => { if (!value) reset(); onOpenChange(value); }}><DialogContent className="max-w-4xl max-h-[90dvh] overflow-y-auto">
    <DialogHeader><DialogTitle>Importer des salariés (CSV)</DialogTitle></DialogHeader>
    <div className="space-y-3 text-sm">
      <p className="text-muted-foreground">Champs acceptés : matricule (facultatif), prénom, nom, type de contrat, courriel, téléphone, poste, service et date d’embauche. Le salaire et le compte bancaire ne sont jamais importés.</p>
      <div className="flex gap-2 flex-wrap"><Button type="button" variant="outline" size="sm" onClick={() => download(false)}>Télécharger le modèle CSV</Button><Button asChild variant="outline" size="sm"><label className="relative cursor-pointer focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2">Choisir un CSV<input className="sr-only" type="file" accept=".csv,text/csv" onChange={(event) => { const file = event.target.files?.[0]; if (file) parse(file); event.currentTarget.value = ""; }} /></label></Button></div>
      {missingCurrency && <p role="alert" className="text-destructive">Devise de paie non configurée : renseignez d’abord les règles de paie (Paramètres RH → Règles de paie).</p>}
      {references.isError && <p role="alert" className="text-destructive">Référentiels RH illisibles : le fichier ne peut pas être vérifié.</p>}
      {error && <p role="alert" className="text-destructive">{error}</p>}{filename && <p className="text-xs text-muted-foreground">{filename} · {valid.length} lignes importables · {invalid.length} à corriger</p>}
      {missingRefs.length > 0 && <div role="region" aria-label="Références absentes du fichier" className="rounded border border-border p-2 text-xs space-y-1">
        <p className="font-medium">{missingRefs.length} valeur(s) du fichier absente(s) des référentiels RH :</p>
        {([["contract_type", "Contrats"], ["department", "Services"], ["job_title", "Postes"]] as const).map(([kind, title]) => {
          const labels = missingRefs.filter((ref) => ref.kind === kind).map((ref) => ref.label);
          return labels.length ? <p key={kind}><span className="font-medium">{title} :</span> {labels.join(", ")}</p> : null;
        })}
        {canManageReferences
          ? <Button type="button" size="sm" disabled={createReferences.isPending} onClick={() => createReferences.mutate(missingRefs)}>
              {createReferences.isPending ? "Création…" : `Créer les ${missingRefs.length} références manquantes`}</Button>
          : <p className="text-muted-foreground">Leur création demande le droit « hr.manage_movement_settings » (Paramètres RH → Référentiels).</p>}
      </div>}
      {invalid.length > 0 && <Button type="button" size="sm" variant="outline" onClick={() => download(true)}>Exporter les lignes en erreur</Button>}
      {rows.length > 0 && <div className="max-h-72 overflow-auto rounded border"><Table aria-label="Prévisualisation des salariés à importer" mobileColumns={[{ label: "Ligne" }, { label: "Matricule" }, { label: "Nom", kind: "primary" }, { label: "Résultat", wide: true }]} className="w-full text-xs md:min-w-[28rem]"><TableHeader><TableRow className="bg-muted text-left"><TableHead className="h-auto p-2">Ligne</TableHead><TableHead className="h-auto p-2">Matricule</TableHead><TableHead className="h-auto p-2">Nom</TableHead><TableHead className="h-auto p-2">Résultat</TableHead></TableRow></TableHeader><TableBody>{rows.map((row) => <TableRow key={row.line} className="border-t"><TableCell className="p-2">{row.line}</TableCell><TableCell className="p-2 font-mono">{row.row.matricule || "(généré)"}</TableCell><TableCell className="p-2">{row.row.first_name} {row.row.last_name}</TableCell><TableCell className={`p-2 ${simulation?.verdicts.get(row.line)?.ok === false ? "text-destructive" : ""}`}>{row.errors.length ? row.errors.join(" · ") : simulation?.verdicts.get(row.line)?.message ?? "Prêt"}</TableCell></TableRow>)}</TableBody></Table></div>}
      {simulation && <p role="status" className={simulation.refused ? "text-destructive" : "text-success"}>
        Contrôle par la base : {simulation.accepted} ligne(s) acceptée(s), {simulation.refused} refusée(s).{simulation.refused ? " L’import est tout ou rien : corrigez les lignes refusées puis simulez de nouveau." : " Rien n’a été créé : lancez l’import."}
      </p>}
      {(runs.data?.length ?? 0) > 0 && <details className="rounded border border-border p-2 text-xs">
        <summary className="cursor-pointer font-medium">Journal des imports ({runs.data!.length})</summary>
        <div className="mt-2 overflow-x-auto"><Table aria-label="Journal des simulations et imports de salariés" mobileColumns={[{ label: "Date", kind: "primary" }, { label: "Type" }, { label: "Fichier", wide: true }, { label: "Lignes" }, { label: "Acceptées" }, { label: "Refusées" }]} className="w-full text-xs">
          <TableHeader><TableRow className="bg-muted text-left"><TableHead className="h-auto p-2">Date</TableHead><TableHead className="h-auto p-2">Type</TableHead><TableHead className="h-auto p-2">Fichier</TableHead><TableHead className="h-auto p-2">Lignes</TableHead><TableHead className="h-auto p-2">Acceptées</TableHead><TableHead className="h-auto p-2">Refusées</TableHead></TableRow></TableHeader>
          <TableBody>{runs.data!.slice(0, 10).map((run) => <TableRow key={run.id} className="border-t"><TableCell className="p-2">{new Date(run.created_at).toLocaleString("fr-FR")}</TableCell><TableCell className="p-2">{run.kind === "import" ? "Import" : "Simulation"}</TableCell><TableCell className="p-2">{run.file_name ?? "—"}</TableCell><TableCell className="p-2">{run.row_count}</TableCell><TableCell className="p-2">{run.ok_count}</TableCell><TableCell className="p-2">{run.error_count}</TableCell></TableRow>)}</TableBody>
        </Table></div>
      </details>}
    </div>
    <DialogFooter><Button variant="outline" onClick={() => onOpenChange(false)}>Fermer</Button><Button variant="outline" disabled={!canCreate || checking || references.isError || missingCurrency || valid.length === 0 || simulating.isPending || importing.isPending} onClick={simulate}>{simulating.isPending ? "Simulation…" : "Simuler l’import"}</Button><Button disabled={!canCreate || checking || references.isError || missingCurrency || valid.length === 0 || importing.isPending || (simulation?.refused ?? 0) > 0} onClick={() => importing.mutate(valid.map((row) => row.row), { onSuccess: () => { reset(); onOpenChange(false); } })}>{importing.isPending ? "Import…" : `Importer ${valid.length} salarié(s)`}</Button></DialogFooter>
  </DialogContent></Dialog>;
}
