import { Table, TableHeader, TableBody, TableHead, TableRow, TableCell } from "@/components/ui/table";
import { useMemo, useState } from "react";
import Papa from "papaparse";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useCreateHrReferences, useEmployees, useHrMovementReferences, useHrPayrollSettings, useHrImportRuns, useImportHrEmployees, useMyHrRoles, useSimulateHrEmployeeImport } from "@/hooks/use-hr-data";
import { markDuplicateHrEmployeeIdentifiers, markUnknownHrReferences, missingHrReferences, normalizeHrEmployeeRow, payrollCurrencyOf, simulationKey, simulationVerdicts } from "@/lib/hr-employee-import";
import { usePayrollRuleVersions } from "@/hooks/use-payroll-rules";

import { tr } from "@/i18n";
import { formatDateTime } from "@/lib/locale-format";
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
      if (!result.meta.fields?.length) { setError(tr("hr:hr_employee_import_dialog.le_fichier_csv_doit_contenir_une")); setRows([]); return; }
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
    <DialogHeader><DialogTitle>{tr("hr:hr_employee_import_dialog.importer_des_salaries_csv")}</DialogTitle></DialogHeader>
    <div className="space-y-3 text-sm">
      <p className="text-muted-foreground">{tr("hr:hr_employee_import_dialog.champs_acceptes_matricule_facultatif_pre")}</p>
      <div className="flex gap-2 flex-wrap"><Button type="button" variant="outline" size="sm" onClick={() => download(false)}>{tr("hr:hr_employee_import_dialog.telecharger_le_modele_csv")}</Button><Button asChild variant="outline" size="sm"><label className="relative cursor-pointer focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2">{tr("hr:hr_employee_import_dialog.choisir_un_csv")}<input className="sr-only" type="file" accept=".csv,text/csv" onChange={(event) => { const file = event.target.files?.[0]; if (file) parse(file); event.currentTarget.value = ""; }} /></label></Button></div>
      {missingCurrency && <p role="alert" className="text-destructive">{tr("hr:hr_employee_import_dialog.devise_de_paie_non_configuree_renseignez")}</p>}
      {references.isError && <p role="alert" className="text-destructive">{tr("hr:hr_employee_import_dialog.referentiels_rh_illisibles_le_fichier_ne")}</p>}
      {error && <p role="alert" className="text-destructive">{error}</p>}{filename && <p className="text-xs text-muted-foreground">{filename} · {valid.length}{" "}{tr("hr:hr_employee_import_dialog.lignes_importables")}{" "}{invalid.length}{" "}{tr("hr:hr_employee_import_dialog.a_corriger")}</p>}
      {missingRefs.length > 0 && <div role="region" aria-label={tr("hr:hr_employee_import_dialog.references_absentes_du_fichier")} className="rounded border border-border p-2 text-xs space-y-1">
        <p className="font-medium">{missingRefs.length}{" "}{tr("hr:hr_employee_import_dialog.valeur_s_du_fichier_absente_s")}</p>
        {([["contract_type", tr("hr:hr_employee_import_dialog.contrats")], ["department", tr("hr:hr_employee_import_dialog.services")], ["job_title", tr("hr:hr_employee_import_dialog.postes")]] as const).map(([kind, title]) => {
          const labels = missingRefs.filter((ref) => ref.kind === kind).map((ref) => ref.label);
          return labels.length ? <p key={kind}><span className="font-medium">{title} :</span> {labels.join(", ")}</p> : null;
        })}
        {canManageReferences
          ? <Button type="button" size="sm" disabled={createReferences.isPending} onClick={() => createReferences.mutate(missingRefs)}>
              {createReferences.isPending ? tr("hr:hr_employee_import_dialog.creation") : tr("hr:hr_employee_import_dialog.creer_les_length_references_manquantes", { length: missingRefs.length })}</Button>
          : <p className="text-muted-foreground">{tr("hr:hr_employee_import_dialog.leur_creation_demande_le_droit_hr")}</p>}
      </div>}
      {invalid.length > 0 && <Button type="button" size="sm" variant="outline" onClick={() => download(true)}>{tr("hr:hr_employee_import_dialog.exporter_les_lignes_en_erreur")}</Button>}
      {rows.length > 0 && <div className="max-h-72 overflow-auto rounded border"><Table aria-label={tr("hr:hr_employee_import_dialog.previsualisation_des_salaries_a_importer")} mobileColumns={[{ label: tr("hr:hr_employee_import_dialog.ligne") }, { label: tr("hr:hr_employee_import_dialog.matricule") }, { label: tr("hr:hr_employee_import_dialog.nom"), kind: "primary" }, { label: tr("hr:hr_employee_import_dialog.resultat"), wide: true }]} className="w-full text-xs md:min-w-[28rem]"><TableHeader><TableRow className="bg-muted text-left"><TableHead className="h-auto p-2">{tr("hr:hr_employee_import_dialog.ligne")}</TableHead><TableHead className="h-auto p-2">{tr("hr:hr_employee_import_dialog.matricule")}</TableHead><TableHead className="h-auto p-2">{tr("hr:hr_employee_import_dialog.nom")}</TableHead><TableHead className="h-auto p-2">{tr("hr:hr_employee_import_dialog.resultat")}</TableHead></TableRow></TableHeader><TableBody>{rows.map((row) => <TableRow key={row.line} className="border-t"><TableCell className="p-2">{row.line}</TableCell><TableCell className="p-2 font-mono">{row.row.matricule || tr("hr:hr_employee_import_dialog.genere")}</TableCell><TableCell className="p-2">{row.row.first_name} {row.row.last_name}</TableCell><TableCell className={`p-2 ${simulation?.verdicts.get(row.line)?.ok === false ? "text-destructive" : ""}`}>{row.errors.length ? row.errors.join(" · ") : simulation?.verdicts.get(row.line)?.message ?? tr("hr:hr_employee_import_dialog.pret")}</TableCell></TableRow>)}</TableBody></Table></div>}
      {simulation && <p role="status" className={simulation.refused ? "text-destructive" : "text-success"}>
        {tr("hr:hr_employee_import_dialog.controle_par_la_base")}{" "}{simulation.accepted}{" "}{tr("hr:hr_employee_import_dialog.ligne_s_acceptee_s")}{" "}{simulation.refused}{" "}{tr("hr:hr_employee_import_dialog.refusee_s")}{simulation.refused ? tr("hr:hr_employee_import_dialog.l_import_est_tout_ou_rien") : tr("hr:hr_employee_import_dialog.rien_n_a_ete_cree_lancez")}
      </p>}
      {(runs.data?.length ?? 0) > 0 && <details className="rounded border border-border p-2 text-xs">
        <summary className="cursor-pointer font-medium">{tr("hr:hr_employee_import_dialog.journal_des_imports")}{runs.data!.length})</summary>
        <div className="mt-2 overflow-x-auto"><Table aria-label={tr("hr:hr_employee_import_dialog.journal_des_simulations_et_imports_de")} mobileColumns={[{ label: tr("hr:hr_employee_import_dialog.date"), kind: "primary" }, { label: tr("hr:hr_employee_import_dialog.type") }, { label: tr("hr:hr_employee_import_dialog.fichier"), wide: true }, { label: tr("hr:hr_employee_import_dialog.lignes") }, { label: tr("hr:hr_employee_import_dialog.acceptees") }, { label: tr("hr:hr_employee_import_dialog.refusees") }]} className="w-full text-xs">
          <TableHeader><TableRow className="bg-muted text-left"><TableHead className="h-auto p-2">{tr("hr:hr_employee_import_dialog.date")}</TableHead><TableHead className="h-auto p-2">{tr("hr:hr_employee_import_dialog.type")}</TableHead><TableHead className="h-auto p-2">{tr("hr:hr_employee_import_dialog.fichier")}</TableHead><TableHead className="h-auto p-2">{tr("hr:hr_employee_import_dialog.lignes")}</TableHead><TableHead className="h-auto p-2">{tr("hr:hr_employee_import_dialog.acceptees")}</TableHead><TableHead className="h-auto p-2">{tr("hr:hr_employee_import_dialog.refusees")}</TableHead></TableRow></TableHeader>
          <TableBody>{runs.data!.slice(0, 10).map((run) => <TableRow key={run.id} className="border-t"><TableCell className="p-2">{formatDateTime(run.created_at)}</TableCell><TableCell className="p-2">{run.kind === "import" ? tr("hr:hr_employee_import_dialog.import") : tr("hr:hr_employee_import_dialog.simulation")}</TableCell><TableCell className="p-2">{run.file_name ?? "—"}</TableCell><TableCell className="p-2">{run.row_count}</TableCell><TableCell className="p-2">{run.ok_count}</TableCell><TableCell className="p-2">{run.error_count}</TableCell></TableRow>)}</TableBody>
        </Table></div>
      </details>}
    </div>
    <DialogFooter><Button variant="outline" onClick={() => onOpenChange(false)}>{tr("hr:hr_employee_import_dialog.fermer")}</Button><Button variant="outline" disabled={!canCreate || checking || references.isError || missingCurrency || valid.length === 0 || simulating.isPending || importing.isPending} onClick={simulate}>{simulating.isPending ? tr("hr:hr_employee_import_dialog.simulation_2") : tr("hr:hr_employee_import_dialog.simuler_l_import")}</Button><Button disabled={!canCreate || checking || references.isError || missingCurrency || valid.length === 0 || importing.isPending || (simulation?.refused ?? 0) > 0} onClick={() => importing.mutate(valid.map((row) => row.row), { onSuccess: () => { reset(); onOpenChange(false); } })}>{importing.isPending ? tr("hr:hr_employee_import_dialog.import_2") : tr("hr:hr_employee_import_dialog.importer_length_salarie_s", { length: valid.length })}</Button></DialogFooter>
  </DialogContent></Dialog>;
}
