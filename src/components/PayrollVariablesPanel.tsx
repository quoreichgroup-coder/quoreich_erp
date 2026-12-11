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

type Mode = "individual" | "collective" | "import";
type Simulation = { runId: string; fingerprint: string; inputs: PayrollVariableInput[]; result: PayrollVariableBatchResult };
const messageOf = (error: unknown) => error && typeof error === "object" && "message" in error ? String(error.message) : "L'opération a échoué. Réessayez.";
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
  const names = new Map(employees.map(e => [e.id, `${e.first_name} ${e.last_name} · ${e.matricule}`]));
  const rows = variablesQuery.data ?? [];
  const blocked = preparation.isError || preparation.isLoading || !preparation.data || preparation.data.run_id !== runId || variablesQuery.isError;
  const pending = !!(preview.isPending || confirm.isPending || reading);
  const lot: PayrollVariableInput[] = mode === "import" ? fileRows : employees.filter(e => collectiveValues[e.id]?.trim()).map((e, i) => ({ line: i + 1, employee_id: e.id, component_id: componentId, [label === "Quantité" ? "quantity" : "amount"]: Number(collectiveValues[e.id]), reason: collectiveReason.trim() }));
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
      setSimulation(null); setFeedback(`${result.created} créée(s), ${result.existing} existante(s). Approbation distincte requise.`);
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
    downloadXlsx(buildXlsx(templateRows, [ { key: "matricule", header: "matricule" }, { key: "component_code", header: "component_code" }, { key: "amount", header: "amount" }, { key: "quantity", header: "quantity" }, { key: "source_key", header: "source_key" }, { key: "reason", header: "reason" } ], "Variables"), `variables-${preparation.data?.period}.xlsx`);
  };
  const componentSelect = (aria: string) => <select id={`${id}-${aria}`} aria-label={aria} value={componentId} onChange={e => changeComponent(e.target.value)} className="h-9 w-full rounded border bg-background px-2 text-xs"><option value="">Choisir une rubrique…</option>{components.map(c => <option key={c.id} value={c.id}>{c.code} · {c.label}</option>)}</select>;
  return <div className="mt-3 space-y-3">
    {preparation.isLoading && <p role="status">Chargement de l’éligibilité à la période…</p>}
    {(preparation.isError || variablesQuery.isError) && <div role="alert" className="text-sm text-destructive">La préparation ou les variables sont indisponibles. La saisie reste bloquée. <Button size="sm" variant="outline" onClick={() => { void preparation.refetch(); void variablesQuery.refetch(); }}>Réessayer la préparation</Button></div>}
    {!!preparation.data?.anomalies.length && <ul aria-label="Anomalies de préparation" className="space-y-2 rounded border p-3 text-xs">{preparation.data.anomalies.map(a => <li key={a.code}><p className="font-medium">{a.message}</p><p className="text-muted-foreground">{a.action}</p></li>)}</ul>}
    {editable && perms.canCreatePayrollRun && <div className="space-y-3 rounded border p-3">
      <div role="group" aria-label="Mode de saisie" className="flex flex-wrap gap-2">{([["individual", "Individuel"], ["collective", "Collectif"], ["import", "Import Excel/CSV"]] as const).map(([key, name]) => <Button key={key} size="sm" variant={mode === key ? "default" : "outline"} aria-pressed={mode === key} disabled={pending} onClick={() => { setMode(key); clearSimulation(); }}>{name}</Button>)}</div>
      <p className="text-xs text-muted-foreground">Période {preparation.data?.period ?? "…"} · salariés et rubriques éligibles déterminés par le serveur, y compris les sorties applicables.</p>
      <fieldset disabled={pending} className="space-y-3">
        {mode === "individual" ? <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
          <div><Label htmlFor={`${id}-employee`}>Salarié</Label><select id={`${id}-employee`} aria-label="Salarié de la variable" value={employeeId} onChange={e => setEmployeeId(e.target.value)} className="h-9 w-full rounded border bg-background px-2 text-xs"><option value="">Choisir…</option>{employees.map(e => <option key={e.id} value={e.id}>{names.get(e.id)}</option>)}</select></div>
          <div><Label htmlFor={`${id}-Rubrique variable`}>Rubrique</Label>{componentSelect("Rubrique variable")}</div>
          <Field label={label} value={value} type="number" onChange={setValue} />
          <Field label="Référence source unique" value={sourceKey} onChange={setSourceKey} />
          <Field label="Motif" value={reason} onChange={setReason} />
          <p className="text-xs text-muted-foreground sm:col-span-2 lg:col-span-5">Référence facultative : numérotation serveur si vide. {label === "Quantité" ? "Saisir le nombre ; le taux de la rubrique reste appliqué par le moteur." : "Saisir la valeur monétaire de la variable."}</p>
          <div className="sm:col-span-2 lg:col-span-5"><Button size="sm" disabled={blocked || !employeeId || !component || !Number.isFinite(Number(value)) || Number(value) <= 0 || !reason.trim() || create.isPending} onClick={submit}>{create.isPending ? "Soumission…" : "Soumettre la variable"}</Button></div>
        </div> : <>
          {mode === "collective" ? <>
            <div><Label htmlFor={`${id}-Rubrique collective`}>Rubrique collective</Label>{componentSelect("Rubrique collective")}</div>
            <Field label="Motif collectif" value={collectiveReason} onChange={v => { setCollectiveReason(v); clearSimulation(); }} />
            <p className="text-xs text-muted-foreground">Laissez les salariés non concernés sans valeur. Les références sont proposées par le serveur à la simulation.</p>
            {component && <div className="max-h-80 overflow-auto"><Table aria-label="Grille collective"><TableHeader><TableRow><TableHead>Salarié</TableHead><TableHead>{label}</TableHead></TableRow></TableHeader><TableBody>{employees.map(e => <TableRow key={e.id}><TableCell>{names.get(e.id)}</TableCell><TableCell><Input aria-label={`${label} · ${e.matricule}`} type="number" min="0" step="0.01" value={collectiveValues[e.id] ?? ""} onChange={event => { setCollectiveValues(v => ({ ...v, [e.id]: event.target.value })); clearSimulation(); }} /></TableCell></TableRow>)}</TableBody></Table></div>}
          </> : <>
            <div><Label htmlFor={`${id}-Rubrique du modèle`}>Rubrique du modèle Excel</Label>{componentSelect("Rubrique du modèle")}</div>
            <Button size="sm" variant="outline" onClick={template} disabled={blocked || !component}>Télécharger le modèle Excel prérempli</Button>
            <p className="text-xs text-muted-foreground">Excel .xlsx ou CSV UTF-8, 2 000 lignes maximum. Colonnes : matricule, component_code, amount, quantity, source_key, reason. Pour quantité × taux, renseignez quantity ; sinon amount. Référence vide : source stable générée par le serveur. Pour une source différente, renseignez une référence distincte.</p>
            <Label htmlFor={`${id}-file`}>Fichier de variables</Label><Input id={`${id}-file`} aria-label="Fichier de variables" type="file" accept=".csv,.xlsx" onChange={e => void loadFile(e.target.files?.[0])} />
            {reading ? <p role="status">Lecture du fichier…</p> : !!fileRows.length && <p>{fileRows.length} ligne(s) prête(s) à simuler.</p>}
          </>}
          <Button size="sm" disabled={blocked || pending || !lot.length || (mode === "collective" && (!component || !collectiveReason.trim()))} onClick={() => void simulate()}>Simuler le lot</Button>
        </>}
      </fieldset>
      {shownSimulation && <div className="space-y-2">
        <p role="status">{shownSimulation.result.valid} valide(s), {shownSimulation.result.invalid} en erreur. Aucune variable créée avant confirmation.</p>
        <div className="max-h-80 overflow-auto"><Table aria-label="Simulation des variables"><TableHeader><TableRow><TableHead>Ligne</TableHead><TableHead>Salarié / rubrique</TableHead><TableHead>Référence source</TableHead><TableHead>Valeur</TableHead><TableHead>Résultat</TableHead></TableRow></TableHeader><TableBody>{shownSimulation.result.rows.map((r, index) => <TableRow key={index}><TableCell>{r.line}</TableCell><TableCell>{names.get(r.employee_id ?? "") ?? r.matricule} · {components.find(c => c.id === r.component_id)?.code ?? r.component_code}</TableCell><TableCell>{r.source_key}</TableCell><TableCell>{r.value_kind === "quantity" ? "Quantité" : "Montant"} : {r.quantity ?? r.amount}</TableCell><TableCell>{r.errors.length ? <span className="text-destructive">{r.errors.join(" · ")}</span> : r.existing ? "Existante, conservée" : "À créer, à approuver"}</TableCell></TableRow>)}</TableBody></Table></div>
        <Button size="sm" disabled={blocked || pending || !!shownSimulation.result.invalid || !shownSimulation.result.valid} onClick={() => void apply()}>Confirmer le lot</Button>
      </div>}
    </div>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {feedback && <p role="status" className="text-sm">{feedback}</p>}
    {variablesQuery.isLoading ? <p className="py-4 text-center text-xs text-muted-foreground">Chargement des variables…</p> : <div className="overflow-auto rounded border">
      <Table aria-label="Variables de paie" className="w-full text-left text-xs"><TableHeader><TableRow><TableHead>Salarié</TableHead><TableHead>Référence</TableHead><TableHead>Motif</TableHead><TableHead>Valeur</TableHead><TableHead>État</TableHead>{perms.canApprovePayrollRun && <TableHead>Décision</TableHead>}</TableRow></TableHeader><TableBody>
        {rows.map(row => { const valueKind = (row as typeof row & { value_kind?: string }).value_kind ?? (components.find(c => c.id === row.component_id)?.calculation_method === "quantity_rate" ? "quantity" : "amount"); return <TableRow key={row.id}>
          <TableCell>{names.get(row.employee_id) ?? row.employee_id.slice(0, 8)}</TableCell><TableCell>{row.source_key}</TableCell><TableCell>{row.reason}</TableCell><TableCell className="tabular-nums">{Number(row.amount).toLocaleString("fr-FR")} · {valueKind === "quantity" ? "Quantité" : "Montant"}</TableCell><TableCell><Badge variant={row.status === "approved" ? "default" : "outline"}>{row.status === "pending" ? "À approuver" : row.status === "approved" ? "Approuvée" : "Rejetée"}</Badge>{row.decision_reason && <div>{row.decision_reason}</div>}</TableCell>
          {perms.canApprovePayrollRun && <TableCell>{editable && row.status === "pending" && <div className="flex gap-1"><Button size="sm" disabled={decide.isPending} onClick={() => decide.mutate({ runId, variableId: row.id, decision: "approve" }, { onSuccess: () => { clearSimulation(); void preparation.refetch(); } })}>Approuver</Button><Button size="sm" variant="outline" disabled={decide.isPending} onClick={async () => { const why = await appPrompt("Motif obligatoire du rejet"); if (why?.trim()) decide.mutate({ runId, variableId: row.id, decision: "reject", reason: why.trim() }, { onSuccess: () => { clearSimulation(); void preparation.refetch(); } }); }}>Rejeter</Button></div>}</TableCell>}
        </TableRow>; })}
        {!rows.length && <TableRow><TableCell colSpan={perms.canApprovePayrollRun ? 6 : 5} className="p-4 text-center text-muted-foreground">Aucune variable saisie pour ce cycle.</TableCell></TableRow>}
      </TableBody></Table>
    </div>}
    {rows.some(row => row.status === "pending") && <p className="text-xs text-warning">Le calcul du cycle reste bloqué tant qu’une variable n’a pas été approuvée ou rejetée.</p>}
  </div>;
}
function Field({ label, value, onChange, type = "text" }: { label: string; value: string; onChange: (value: string) => void; type?: string }) {
  const id = useId();
  return <div className="space-y-1"><Label htmlFor={id} className="text-xs">{label}</Label><Input id={id} aria-label={label} type={type} min={type === "number" ? "0" : undefined} step={type === "number" ? "0.01" : undefined} value={value} onChange={e => onChange(e.target.value)} className="h-9 text-xs" /></div>;
}
