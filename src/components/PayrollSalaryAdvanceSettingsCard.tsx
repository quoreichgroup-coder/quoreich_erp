import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { useMyAccess } from "@/hooks/use-my-access";
import { useHrPayrollComponents } from "@/hooks/use-hr-data";
import { usePayrollSalaryAdvanceSettings, useSetPayrollSalaryAdvanceSettings } from "@/hooks/use-hr-payments";

export function PayrollSalaryAdvanceSettingsCard() {
  const { data: access } = useMyAccess();
  const canEdit = (access?.permissions ?? []).includes("hr.payroll_settings") && (access?.permissions ?? []).includes("hr.view_sensitive");
  const components = useHrPayrollComponents();
  const current = usePayrollSalaryAdvanceSettings();
  const save = useSetPayrollSalaryAdvanceSettings();
  const [selected, setSelected] = useState("");
  const options = (components.data ?? []).filter((c) => c.active && c.kind === "deduction");
  const value = selected || current.data?.deduction_component_id || "";
  return <section className="space-y-3 rounded-lg border border-border bg-card p-4" aria-labelledby="salary-advance-settings-title">
    <div><h2 id="salary-advance-settings-title" className="text-sm font-semibold">Récupération des avances sur salaire</h2>
      <p className="mt-1 text-xs text-muted-foreground">Choisissez une rubrique de retenue qui impute le compte configuré dans l’onglet Comptabilisation. La paie conserve son approbation habituelle.</p></div>
    {current.data && <p className="text-xs">Configuration actuelle : <strong>{current.data.component_code} · {current.data.component_label}</strong>
      {current.data.component_account_code ? ` · compte ${current.data.component_account_code}` : " · compte de rubrique à vérifier"}</p>}
    {canEdit && <div className="flex flex-wrap items-end gap-2">
      <div className="min-w-64 space-y-1"><Label htmlFor="salary-advance-component">Rubrique de retenue</Label>
        <select id="salary-advance-component" value={value} onChange={(e) => setSelected(e.target.value)} className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm">
          <option value="">Choisir une rubrique…</option>{options.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.label} · compte {c.gl_account_code || "non défini"}</option>)}
        </select></div>
      <Button size="sm" disabled={!value || save.isPending || value === current.data?.deduction_component_id} onClick={() => save.mutate(value,{onSuccess:()=>setSelected("")})}>Enregistrer</Button>
    </div>}
    {!options.length && <p className="text-xs text-muted-foreground">Créez d’abord une rubrique de type « retenue » avec le compte de créance configuré dans Comptabilisation.</p>}
    {current.isError && <p role="alert" className="text-xs text-destructive">Lecture du paramétrage impossible.</p>}
  </section>;
}
