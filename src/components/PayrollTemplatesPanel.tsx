import { useMemo, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useEmployees, useHrPayrollComponents } from "@/hooks/use-hr-data";
import { useApplyPayrollTemplate, usePayrollTemplateAccess, usePayrollTemplates, usePreviewPayrollTemplate, useSavePayrollTemplate, type PayrollTemplate, type PayrollTemplatePreview } from "@/hooks/use-payroll-templates";

import { tr } from "@/i18n";
import { formatNumber } from "@/lib/locale-format";
export function PayrollTemplatesPanel({ employeeIds }: { employeeIds?: string[] }) {
  const access = usePayrollTemplateAccess();
  const { data: templates = [] } = usePayrollTemplates(access);
  const { data: employees = [] } = useEmployees();
  const { data: components = [] } = useHrPayrollComponents(false);
  const preview = usePreviewPayrollTemplate(); const apply = useApplyPayrollTemplate(); const save = useSavePayrollTemplate();
  const [templateId, setTemplateId] = useState(""); const [employeeId, setEmployeeId] = useState("");
  const [effectiveFrom, setEffectiveFrom] = useState(""); const [effectiveTo, setEffectiveTo] = useState("");
  const [code, setCode] = useState(""); const [label, setLabel] = useState(""); const [templateFrom, setTemplateFrom] = useState(""); const [lineIds, setLineIds] = useState<string[]>([]);
  const [result, setResult] = useState<PayrollTemplatePreview | null>(null); const [lastApplied, setLastApplied] = useState<PayrollTemplatePreview | null>(null);
  const template = templates.find((item: PayrollTemplate) => item.id === templateId);
  const revision = template?.revisions.find((item) => item.revision === template.revision) ?? template?.revisions[0];
  const selectedEmployees = useMemo(() => employeeIds?.length ? employeeIds : employeeId ? [employeeId] : [], [employeeIds, employeeId]);
  const input = () => ({ revision: revision?.revision, employee_ids: selectedEmployees, effective_from: effectiveFrom, effective_to: effectiveTo || null });
  const simulate = async () => {
    if (!template || !selectedEmployees.length || !effectiveFrom) return;
    const next = await preview.mutateAsync({ templateId, input: input() }); setResult(next); setLastApplied(null);
  };
  const confirm = async () => {
    if (!template || !result?.preview_hash) return;
    const next = await apply.mutateAsync({ templateId, input: { ...input(), preview_hash: result.preview_hash } }); setLastApplied(next); setResult(null);
  };
  const invalidate = (setter: (value: null) => void) => () => setter(null);
  const disabled = !access || !templateId || !revision || !selectedEmployees.length || !effectiveFrom || (effectiveTo && effectiveTo < effectiveFrom);
  const componentById = new Map(components.map((component) => [component.id, component]));
  return <section className="space-y-3 rounded-md border p-3" aria-labelledby="payroll-templates-heading">
    <div><h3 id="payroll-templates-heading" className="text-sm font-semibold">{tr("hr:payroll_templates_panel.modeles_de_bulletins")}</h3><p className="text-xs text-muted-foreground">{tr("hr:payroll_templates_panel.la_simulation_ajoute_uniquement_les_rubr")}</p></div>
    {!access ? <p className="text-xs text-muted-foreground">{tr("hr:payroll_templates_panel.le_droit_de_configuration_sensible_est")}</p> : <>
      <details className="rounded border p-2"><summary className="cursor-pointer text-xs font-medium">{tr("hr:payroll_templates_panel.creer_un_modele_depuis_les_rubriques")}</summary>
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          <div className="space-y-1"><Label htmlFor="payroll-template-code">{tr("hr:payroll_templates_panel.code_du_modele")}</Label><Input id="payroll-template-code" value={code} onChange={(event) => setCode(event.target.value)} /></div>
          <div className="space-y-1"><Label htmlFor="payroll-template-label">{tr("hr:payroll_templates_panel.nom_du_modele")}</Label><Input id="payroll-template-label" value={label} onChange={(event) => setLabel(event.target.value)} /></div>
          <div className="space-y-1"><Label htmlFor="payroll-template-from">{tr("hr:payroll_templates_panel.date_d_effet_de_la_revision")}</Label><Input id="payroll-template-from" type="date" value={templateFrom} onChange={(event) => setTemplateFrom(event.target.value)} /></div>
          <fieldset className="space-y-1 sm:col-span-2"><legend className="text-xs font-medium">{tr("hr:payroll_templates_panel.rubriques_configurees")}</legend>{components.map((component) => <label key={component.id} className="flex items-center gap-2 text-xs"><input type="checkbox" checked={lineIds.includes(component.id)} onChange={(event) => setLineIds((current) => event.target.checked ? [...current, component.id] : current.filter((id) => id !== component.id))} />{component.code} · {component.label} ({component.calculation_method})</label>)}</fieldset>
          <Button type="button" disabled={!code.trim() || !label.trim() || !templateFrom || !lineIds.length || save.isPending} onClick={() => void save.mutateAsync({ code: code.trim(), label: label.trim(), active: true, effective_from: templateFrom, lines: lineIds.map((component_id) => ({ component_id, amount_override: null, quantity: null })) }).then(() => { setCode(""); setLabel(""); setTemplateFrom(""); setLineIds([]); })}>{tr("hr:payroll_templates_panel.enregistrer_le_modele")}</Button>
        </div>
      </details>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <div className="space-y-1"><Label>{tr("hr:payroll_templates_panel.modele_a_appliquer")}</Label><Select value={templateId} onValueChange={(value) => { setTemplateId(value); setResult(null); setLastApplied(null); }}><SelectTrigger aria-label={tr("hr:payroll_templates_panel.modele_a_appliquer")}><SelectValue placeholder={tr("hr:payroll_templates_panel.choisir_un_modele")} /></SelectTrigger><SelectContent>{templates.filter((item) => item.active).map((item) => <SelectItem key={item.id} value={item.id}>{item.code} · {item.label}</SelectItem>)}</SelectContent></Select></div>
        {!employeeIds?.length && <div className="space-y-1"><Label>{tr("hr:payroll_templates_panel.salarie")}</Label><Select value={employeeId} onValueChange={(value) => { setEmployeeId(value); setResult(null); }}><SelectTrigger aria-label={tr("hr:payroll_templates_panel.salarie")}><SelectValue placeholder={tr("hr:payroll_templates_panel.choisir_un_salarie")} /></SelectTrigger><SelectContent>{employees.map((item) => <SelectItem key={item.id} value={item.id}>{item.matricule} · {item.first_name} {item.last_name}</SelectItem>)}</SelectContent></Select></div>}
        <div className="space-y-1"><Label htmlFor="template-effective-from">{tr("hr:payroll_templates_panel.date_d_effet_du_modele")}</Label><Input id="template-effective-from" type="date" value={effectiveFrom} onChange={(event) => { setEffectiveFrom(event.target.value); setResult(null); }} /></div>
        <div className="space-y-1"><Label htmlFor="template-effective-to">{tr("hr:payroll_templates_panel.fin_d_effet_facultatif")}</Label><Input id="template-effective-to" type="date" value={effectiveTo} onChange={(event) => { setEffectiveTo(event.target.value); setResult(null); }} /></div>
      </div>
      <div className="flex flex-wrap gap-2"><Button type="button" variant="outline" disabled={disabled || preview.isPending} onClick={() => void simulate()}>{tr("hr:payroll_templates_panel.simuler_l_application")}</Button>{result && result.created > 0 && result.blocked === 0 && <Button type="button" disabled={apply.isPending} onClick={() => void confirm()}>{tr("hr:payroll_templates_panel.confirmer_les_ajouts")}</Button>}</div>
      {preview.isError && <Alert variant="destructive"><AlertDescription>{(preview.error as Error)?.message ?? tr("hr:payroll_templates_panel.la_simulation_a_echoue")}</AlertDescription></Alert>}
      {apply.isError && <Alert variant="destructive"><AlertDescription>{(apply.error as Error)?.message ?? tr("hr:payroll_templates_panel.l_application_a_echoue")}</AlertDescription></Alert>}
      {result && <div className="space-y-1 rounded border p-2 text-xs" aria-live="polite">{result.rows.map((row, index) => <div key={`${row.employee_id}-${row.component_id}-${index}`} className="border-b py-1"><strong>{row.matricule ?? employees.find((item) => item.id === row.employee_id)?.matricule ?? row.employee_id} · {row.component_code}</strong><span className="ml-2">{row.reason ?? (row.action === "create" ? tr("hr:payroll_templates_panel.rubrique_a_ajouter") : row.action)}</span>{row.existing?.map((item) => <span key={item.id} className="ml-2">{formatNumber(Number(item.amount_override ?? componentById.get(row.component_id)?.amount ?? 0))} · {item.quantity ?? "—"} · {item.active ? tr("hr:payroll_templates_panel.active") : tr("hr:payroll_templates_panel.inactive")}</span>)}</div>)}<p>{result.created}{" "}{tr("hr:payroll_templates_panel.a_ajouter")}{" "}{result.existing}{" "}{tr("hr:payroll_templates_panel.deja_presentes")}{" "}{result.preserved}{" "}{tr("hr:payroll_templates_panel.exception_s_conservee_s")}{" "}{result.blocked}{" "}{tr("hr:payroll_templates_panel.bloquee_s")}</p></div>}
      {lastApplied && <Alert><AlertDescription>{lastApplied.created}{" "}{tr("hr:payroll_templates_panel.ajout_s")}{" "}{lastApplied.preserved}{" "}{tr("hr:payroll_templates_panel.exception_s_conservee_s_2")}</AlertDescription></Alert>}
    </>}
  </section>;
}
