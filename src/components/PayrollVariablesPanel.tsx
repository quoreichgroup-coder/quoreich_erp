import { useId, useRef, useState } from "react";
import { appPrompt } from "@/lib/app-dialogs";
import { Table, TableHeader, TableBody, TableHead, TableRow, TableCell } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { usePayrollRunVariables, useCreatePayrollRunVariable, useDecidePayrollRunVariable, useMyHrRoles } from "@/hooks/use-hr-data";
import { usePayrollPreparation, usePreviewPayrollVariables, useConfirmPayrollVariables } from "@/hooks/use-payroll-preparation";
import { parsePayrollVariableFile, variableValueLabel, type PayrollVariableInput, type PayrollVariableBatchResult } from "@/lib/payroll-preparation";
import { buildXlsx, downloadXlsx } from "@/lib/xlsx";

import { tr } from "@/i18n";
import { formatNumber } from "@/lib/locale-format";
type Mode = "individual" | "collective" | "import";
type Simulation = { runId: string; fingerprint: string; inputs: PayrollVariableInput[]; result: PayrollVariableBatchResult };
const messageOf = (error: unknown) => error && typeof error === "object" && "message" in error ? String(error.message) : tr("hr:payroll_variables_panel.l_operation_a_echoue_reessayez");
export function PayrollVariablesPanel({ runId, status }: { runId: string; status: string }) {
  const id = useId();
  const perms = useMyHrRoles();
  const editable = status === "draft";
  const variablesQuery = usePayrollRunVariables(runId);
  const preparation = usePayrollPreparation(runId);
  const create = useCreatePayrollRunVariable();
  const decide = useDecidePayrollRunVariable();
  const preview = usePreviewPayrollVariables();
  const confirm = useConfirmPayrollVariables();
  const [mode, setMode] = useState<Mode>("individual");
  const [employeeId, setEmployeeId] = useState("");
  const [componentId, setComponentId] = useState("");
  const [value, setValue] = useState("");
  const [sourceKey, setSourceKey] = useState("");
  const [reason, setReason] = useState("");
  const [collectiveValues, setCollectiveValues] = useState<Record<string, string>>({});
  const [collectiveReason, setCollectiveReason] = useState("");
  const [fileRows, setFileRows] = useState<PayrollVariableInput[]>([]);
  const [reading, setReading] = useState(false);
  const [simulation, setSimulation] = useState<Simulation | null>(null);
  const [feedback, setFeedback] = useState("");
  const [error, setError] = useState("");
  const fileSequence = useRef(0);
  const employees = preparation.data?.employees ?? [];
  const components = preparation.data?.components ?? [];
  const component = components.find(c => c.id === componentId);
  const label = variableValueLabel(component?.calculation_method);
  const byQuantity = component?.calculation_method === "quantity_rate";
  const names = new Map(employees.map(e => [e.id, `${e.first_name} ${e.last_name} · ${e.matricule}`]));
  const rows = variablesQuery.data ?? [];
  const blocked = preparation.isError || preparation.isLoading || !preparation.data || preparation.data.run_id !== runId || variablesQuery.isError;
  const pending = !!(preview.isPending || confirm.isPending || reading);
  const lot: PayrollVariableInput[] = mode === "import" ? fileRows : employees.filter(e => collectiveValues[e.id]?.trim()).map((e, i) => ({ line: i + 1, employee_id: e.id, component_id: componentId, [byQuantity ? "quantity" : "amount"]: Number(collectiveValues[e.id]), reason: collectiveReason.trim() }));
  const fingerprint = JSON.stringify({ mode, lot });
  const shownSimulation = simulation?.runId === runId && simulation.fingerprint === fingerprint ? simulation : null;
  const clearSimulation = () => { setSimulation(null); setFeedback(""); setError(""); };
  const changeComponent = (next: string) => { setComponentId(next); setValue(""); setCollectiveValues({}); clearSimulation(); };
  const submit = () => {
    if (blocked || !component || !employees.some(e => e.id === employeeId) || !Number.isFinite(Number(value)) || Number(value) <= 0 || !reason.trim()) return;
    create.mutate({ runId, employee_id: employeeId, component_id: componentId, amount: Number(value), source_key: sourceKey.trim(), reason: reason.trim() }, { onSuccess: () => { setValue(""); setSourceKey(""); setReason(""); clearSimulation(); void preparation.refetch(); } });
  };
  const simulate = async () => {
    if (blocked || pending || !lot.length) return;
    setError(""); setFeedback(""); setSimulation(null);
    const inputs = structuredClone(lot);
    try { const result = await preview.mutateAsync({ runId, rows: inputs }); setSimulation({ runId, fingerprint, inputs, result }); }
    catch (e) { setError(messageOf(e)); }
  };
  const apply = async () => {
    if (!shownSimulation || blocked || pending || shownSimulation.result.invalid || !shownSimulation.result.valid) return;
    try {
      const result = await confirm.mutateAsync({ runId, rows: shownSimulation.inputs });
      setSimulation(null); setFeedback(tr("hr:payroll_variables_panel.created_creee_s_existing_existante_s", { created: result.created, existing: result.existing }));
      void preparation.refetch();
    } catch (e) { setSimulation(null); setError(messageOf(e)); }
  };
  const loadFile = async (file?: File) => {
    const sequence = ++fileSequence.current;
    setFileRows([]); clearSimulation();
    if (!file) return;
    setReading(true);
    try { const parsed = await parsePayrollVariableFile(file); if (sequence === fileSequence.current) setFileRows(parsed); }
    catch (e) { if (sequence === fileSequence.current) setError(messageOf(e)); }
    finally { if (sequence === fileSequence.current) setReading(false); }
  };
  const template = () => {
    if (!component) return;
    const templateRows = employees.map(e => ({ matricule: e.matricule, component_code: component.code, amount: "", quantity: "", source_key: "", reason: "" }));
    downloadXlsx(buildXlsx(templateRows, [ { key: "matricule", header: "matricule" }, { key: "component_code", header: "component_code" }, { key: "amount", header: "amount" }, { key: "quantity", header: "quantity" }, { key: "source_key", header: "source_key" }, { key: "reason", header: "reason" } ], tr("hr:payroll_variables_panel.variables")), `variables-${preparation.data?.period}.xlsx`);
  };
  const componentSelect = (aria: string) => <select id={`${id}-component`} aria-label={aria} value={componentId} onChange={e => changeComponent(e.target.value)} className="h-9 w-full rounded border bg-background px-2 text-xs"><option value="">{tr("hr:payroll_variables_panel.choisir_une_rubrique")}</option>{components.map(c => <option key={c.id} value={c.id}>{c.code} · {c.label}</option>)}</select>;
  return <div className="mt-3 space-y-3">
    {preparation.isLoading && <p role="status">{tr("hr:payroll_variables_panel.chargement_de_l_eligibilite_a_la")}</p>}
    {(preparation.isError || variablesQuery.isError) && <div role="alert" className="text-sm text-destructive">{tr("hr:payroll_variables_panel.la_preparation_ou_les_variables_sont")}{" "}<Button size="sm" variant="outline" onClick={() => { void preparation.refetch(); void variablesQuery.refetch(); }}>{tr("hr:payroll_variables_panel.reessayer_la_preparation")}</Button></div>}
    {!!preparation.data?.anomalies.length && <ul aria-label={tr("hr:payroll_variables_panel.anomalies_de_preparation")} className="space-y-2 rounded border p-3 text-xs">{preparation.data.anomalies.map(a => <li key={a.code}><p className="font-medium">{a.message}</p><p className="text-muted-foreground">{a.action}</p></li>)}</ul>}
    {editable && perms.canCreatePayrollRun && <div className="space-y-3 rounded border p-3">
      <div role="group" aria-label={tr("hr:payroll_variables_panel.mode_de_saisie")} className="flex flex-wrap gap-2">{([["individual", tr("hr:payroll_variables_panel.individuel")], ["collective", tr("hr:payroll_variables_panel.collectif")], ["import", tr("hr:payroll_variables_panel.import_excel_csv")]] as const).map(([key, name]) => <Button key={key} size="sm" variant={mode === key ? "default" : "outline"} aria-pressed={mode === key} disabled={pending} onClick={() => { setMode(key); clearSimulation(); }}>{name}</Button>)}</div>
      <p className="text-xs text-muted-foreground">{tr("hr:payroll_variables_panel.periode")}{" "}{preparation.data?.period ?? "…"}{" "}{tr("hr:payroll_variables_panel.salaries_et_rubriques_eligibles_determin")}</p>
      <fieldset disabled={pending} className="space-y-3">
        {mode === "individual" ? <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
          <div><Label htmlFor={`${id}-employee`}>{tr("hr:payroll_variables_panel.salarie")}</Label><select id={`${id}-employee`} aria-label={tr("hr:payroll_variables_panel.salarie_de_la_variable")} value={employeeId} onChange={e => setEmployeeId(e.target.value)} className="h-9 w-full rounded border bg-background px-2 text-xs"><option value="">{tr("hr:payroll_variables_panel.choisir")}</option>{employees.map(e => <option key={e.id} value={e.id}>{names.get(e.id)}</option>)}</select></div>
          <div><Label htmlFor={`${id}-component`}>{tr("hr:payroll_variables_panel.rubrique")}</Label>{componentSelect(tr("hr:payroll_variables_panel.rubrique_variable"))}</div>
          <Field label={label} value={value} type="number" onChange={setValue} />
          <Field label={tr("hr:payroll_variables_panel.reference_source_unique")} value={sourceKey} onChange={setSourceKey} />
          <Field label={tr("hr:payroll_variables_panel.motif")} value={reason} onChange={setReason} />
          <p className="text-xs text-muted-foreground sm:col-span-2 lg:col-span-5">{tr("hr:payroll_variables_panel.reference_facultative_numerotation_serve")}{" "}{byQuantity ? tr("hr:payroll_variables_panel.saisir_le_nombre_le_taux_de") : tr("hr:payroll_variables_panel.saisir_la_valeur_monetaire_de_la")}</p>
          <div className="sm:col-span-2 lg:col-span-5"><Button size="sm" disabled={blocked || !employeeId || !component || !Number.isFinite(Number(value)) || Number(value) <= 0 || !reason.trim() || create.isPending} onClick={submit}>{create.isPending ? tr("hr:payroll_variables_panel.soumission") : tr("hr:payroll_variables_panel.soumettre_la_variable")}</Button></div>
        </div> : <>
          {mode === "collective" ? <>
            <div><Label htmlFor={`${id}-component`}>{tr("hr:payroll_variables_panel.rubrique_collective")}</Label>{componentSelect(tr("hr:payroll_variables_panel.rubrique_collective"))}</div>
            <Field label={tr("hr:payroll_variables_panel.motif_collectif")} value={collectiveReason} onChange={v => { setCollectiveReason(v); clearSimulation(); }} />
            <p className="text-xs text-muted-foreground">{tr("hr:payroll_variables_panel.laissez_les_salaries_non_concernes_sans")}</p>
            {component && <div className="max-h-80 overflow-auto"><Table aria-label={tr("hr:payroll_variables_panel.grille_collective")}><TableHeader><TableRow><TableHead>{tr("hr:payroll_variables_panel.salarie")}</TableHead><TableHead>{label}</TableHead></TableRow></TableHeader><TableBody>{employees.map(e => <TableRow key={e.id}><TableCell>{names.get(e.id)}</TableCell><TableCell><Input aria-label={`${label} · ${e.matricule}`} type="number" min="0" step="0.01" value={collectiveValues[e.id] ?? ""} onChange={event => { setCollectiveValues(v => ({ ...v, [e.id]: event.target.value })); clearSimulation(); }} /></TableCell></TableRow>)}</TableBody></Table></div>}
          </> : <>
            <div><Label htmlFor={`${id}-component`}>{tr("hr:payroll_variables_panel.rubrique_du_modele_excel")}</Label>{componentSelect(tr("hr:payroll_variables_panel.rubrique_du_modele"))}</div>
            <Button size="sm" variant="outline" onClick={template} disabled={blocked || !component}>{tr("hr:payroll_variables_panel.telecharger_le_modele_excel_prerempli")}</Button>
            <p className="text-xs text-muted-foreground">{tr("hr:payroll_variables_panel.excel_xlsx_ou_csv_utf_8")}</p>
            <Label htmlFor={`${id}-file`}>{tr("hr:payroll_variables_panel.fichier_de_variables")}</Label><Input id={`${id}-file`} aria-label={tr("hr:payroll_variables_panel.fichier_de_variables")} type="file" accept=".csv,.xlsx" onChange={e => void loadFile(e.target.files?.[0])} />
            {reading ? <p role="status">{tr("hr:payroll_variables_panel.lecture_du_fichier")}</p> : !!fileRows.length && <p>{fileRows.length}{" "}{tr("hr:payroll_variables_panel.ligne_s_prete_s_a_simuler")}</p>}
          </>}
          <Button size="sm" disabled={blocked || pending || !lot.length || (mode === "collective" && (!component || !collectiveReason.trim()))} onClick={() => void simulate()}>{tr("hr:payroll_variables_panel.simuler_le_lot")}</Button>
        </>}
      </fieldset>
      {shownSimulation && <div className="space-y-2">
        <p role="status">{shownSimulation.result.valid}{" "}{tr("hr:payroll_variables_panel.valide_s")}{" "}{shownSimulation.result.invalid}{" "}{tr("hr:payroll_variables_panel.en_erreur_aucune_variable_creee_avant")}</p>
        <div className="max-h-80 overflow-auto"><Table aria-label={tr("hr:payroll_variables_panel.simulation_des_variables")}><TableHeader><TableRow><TableHead>{tr("hr:payroll_variables_panel.ligne")}</TableHead><TableHead>{tr("hr:payroll_variables_panel.salarie_rubrique")}</TableHead><TableHead>{tr("hr:payroll_variables_panel.reference_source")}</TableHead><TableHead>{tr("hr:payroll_variables_panel.valeur")}</TableHead><TableHead>{tr("hr:payroll_variables_panel.resultat")}</TableHead></TableRow></TableHeader><TableBody>{shownSimulation.result.rows.map((r, index) => <TableRow key={index}><TableCell>{r.line}</TableCell><TableCell>{names.get(r.employee_id ?? "") ?? r.matricule} · {components.find(c => c.id === r.component_id)?.code ?? r.component_code}</TableCell><TableCell>{r.source_key}</TableCell><TableCell>{r.value_kind === "quantity" ? tr("hr:payroll_variables_panel.quantite") : tr("hr:payroll_variables_panel.montant")} : {r.quantity ?? r.amount}</TableCell><TableCell>{r.errors.length ? <span className="text-destructive">{r.errors.join(" · ")}</span> : r.existing ? tr("hr:payroll_variables_panel.existante_conservee") : tr("hr:payroll_variables_panel.a_creer_a_approuver")}</TableCell></TableRow>)}</TableBody></Table></div>
        <Button size="sm" disabled={blocked || pending || !!shownSimulation.result.invalid || !shownSimulation.result.valid} onClick={() => void apply()}>{tr("hr:payroll_variables_panel.confirmer_le_lot")}</Button>
      </div>}
    </div>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {feedback && <p role="status" className="text-sm">{feedback}</p>}
    {variablesQuery.isLoading ? <p className="py-4 text-center text-xs text-muted-foreground">{tr("hr:payroll_variables_panel.chargement_des_variables")}</p> : <div className="overflow-auto rounded border">
      <Table aria-label={tr("hr:payroll_variables_panel.variables_de_paie")} className="w-full text-left text-xs"><TableHeader><TableRow><TableHead>{tr("hr:payroll_variables_panel.salarie")}</TableHead><TableHead>{tr("hr:payroll_variables_panel.reference")}</TableHead><TableHead>{tr("hr:payroll_variables_panel.motif")}</TableHead><TableHead>{tr("hr:payroll_variables_panel.valeur")}</TableHead><TableHead>{tr("hr:payroll_variables_panel.etat")}</TableHead>{perms.canApprovePayrollRun && <TableHead>{tr("hr:payroll_variables_panel.decision")}</TableHead>}</TableRow></TableHeader><TableBody>
        {rows.map(row => { const valueKind = (row as typeof row & { value_kind?: string }).value_kind ?? (components.find(c => c.id === row.component_id)?.calculation_method === "quantity_rate" ? "quantity" : "amount"); return <TableRow key={row.id}>
          <TableCell>{names.get(row.employee_id) ?? row.employee_id.slice(0, 8)}</TableCell><TableCell>{row.source_key}</TableCell><TableCell>{row.reason}</TableCell><TableCell className="tabular-nums">{formatNumber(Number(row.amount))} · {valueKind === "quantity" ? tr("hr:payroll_variables_panel.quantite") : tr("hr:payroll_variables_panel.montant")}</TableCell><TableCell><Badge variant={row.status === "approved" ? "default" : "outline"}>{row.status === "pending" ? tr("hr:payroll_variables_panel.a_approuver") : row.status === "approved" ? tr("hr:payroll_variables_panel.approuvee") : tr("hr:payroll_variables_panel.rejetee")}</Badge>{row.decision_reason && <div>{row.decision_reason}</div>}</TableCell>
          {perms.canApprovePayrollRun && <TableCell>{editable && row.status === "pending" && <div className="flex gap-1"><Button size="sm" disabled={decide.isPending} onClick={() => decide.mutate({ runId, variableId: row.id, decision: "approve" }, { onSuccess: () => { clearSimulation(); void preparation.refetch(); } })}>{tr("hr:payroll_variables_panel.approuver")}</Button><Button size="sm" variant="outline" disabled={decide.isPending} onClick={async () => { const why = await appPrompt(tr("hr:payroll_variables_panel.motif_obligatoire_du_rejet")); if (why?.trim()) decide.mutate({ runId, variableId: row.id, decision: "reject", reason: why.trim() }, { onSuccess: () => { clearSimulation(); void preparation.refetch(); } }); }}>{tr("hr:payroll_variables_panel.rejeter")}</Button></div>}</TableCell>}
        </TableRow>; })}
        {!rows.length && <TableRow><TableCell colSpan={perms.canApprovePayrollRun ? 6 : 5} className="p-4 text-center text-muted-foreground">{tr("hr:payroll_variables_panel.aucune_variable_saisie_pour_ce_cycle")}</TableCell></TableRow>}
      </TableBody></Table>
    </div>}
    {rows.some(row => row.status === "pending") && <p className="text-xs text-warning">{tr("hr:payroll_variables_panel.le_calcul_du_cycle_reste_bloque")}</p>}
  </div>;
}
function Field({ label, value, onChange, type = "text" }: { label: string; value: string; onChange: (value: string) => void; type?: string }) {
  const id = useId();
  return <div className="space-y-1"><Label htmlFor={id} className="text-xs">{label}</Label><Input id={id} aria-label={label} type={type} min={type === "number" ? "0" : undefined} step={type === "number" ? "0.01" : undefined} value={value} onChange={e => onChange(e.target.value)} className="h-9 text-xs" /></div>;
}
