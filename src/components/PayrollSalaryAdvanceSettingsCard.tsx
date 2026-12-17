import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { useMyAccess } from "@/hooks/use-my-access";
import { useHrPayrollComponents } from "@/hooks/use-hr-data";
import { usePayrollSalaryAdvanceSettings, useSetPayrollSalaryAdvanceLimit, useSetPayrollSalaryAdvanceSettings } from "@/hooks/use-hr-payments";

import { tr } from "@/i18n";
export function PayrollSalaryAdvanceSettingsCard() {
  const { data: access } = useMyAccess();
  const canEdit = (access?.permissions ?? []).includes("hr.payroll_settings") && (access?.permissions ?? []).includes("hr.view_sensitive");
  const components = useHrPayrollComponents();
  const current = usePayrollSalaryAdvanceSettings();
  const save = useSetPayrollSalaryAdvanceSettings();
  const saveLimit = useSetPayrollSalaryAdvanceLimit();
  const [selected, setSelected] = useState("");
  const [limit, setLimit] = useState<string | null>(null);
  const currentLimit = current.data?.max_pct_of_base ?? null;
  const limitValue = limit ?? (currentLimit == null ? "" : String(currentLimit));
  const limitNumber = limitValue.trim() === "" ? null : Number(limitValue.replace(",", "."));
  const limitValid = limitNumber === null || (Number.isFinite(limitNumber) && limitNumber > 0 && limitNumber <= 100);
  const options = (components.data ?? []).filter((c) => c.active && c.kind === "deduction");
  const value = selected || current.data?.deduction_component_id || "";
  return <section className="space-y-3 rounded-lg border border-border bg-card p-4" aria-labelledby="salary-advance-settings-title">
    <div><h2 id="salary-advance-settings-title" className="text-sm font-semibold">{tr("hr:payroll_salary_advance_settings_card.recuperation_des_avances_sur_salaire")}</h2>
      <p className="mt-1 text-xs text-muted-foreground">{tr("hr:payroll_salary_advance_settings_card.choisissez_une_rubrique_de_retenue_qui")}</p></div>
    {current.data?.deduction_component_id && <p className="text-xs">{tr("hr:payroll_salary_advance_settings_card.configuration_actuelle")}{" "}<strong>{current.data.component_code} · {current.data.component_label}</strong>
      {current.data.component_account_code ? tr("hr:payroll_salary_advance_settings_card.compte_component_account_code", { component_account_code: current.data.component_account_code }) : tr("hr:payroll_salary_advance_settings_card.compte_de_rubrique_a_verifier")}</p>}
    {canEdit && <div className="flex flex-wrap items-end gap-2">
      <div className="min-w-64 space-y-1"><Label htmlFor="salary-advance-component">{tr("hr:payroll_salary_advance_settings_card.rubrique_de_retenue")}</Label>
        <select id="salary-advance-component" value={value} onChange={(e) => setSelected(e.target.value)} className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm">
          <option value="">{tr("hr:payroll_salary_advance_settings_card.choisir_une_rubrique")}</option>{options.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.label}{" "}{tr("hr:payroll_salary_advance_settings_card.compte")}{" "}{c.gl_account_code || tr("hr:payroll_salary_advance_settings_card.non_defini")}</option>)}
        </select></div>
      <Button size="sm" disabled={!value || save.isPending || value === current.data?.deduction_component_id} onClick={() => save.mutate(value,{onSuccess:()=>setSelected("")})}>{tr("hr:payroll_salary_advance_settings_card.enregistrer")}</Button>
    </div>}
    {canEdit && <div className="flex flex-wrap items-end gap-2 border-t border-border pt-3">
      <div className="w-full space-y-1 sm:w-64"><Label htmlFor="salary-advance-limit">{tr("hr:payroll_salary_advance_settings_card.plafond_par_salarie_du_salaire_de")}</Label>
        <input id="salary-advance-limit" inputMode="decimal" value={limitValue} placeholder={tr("hr:payroll_salary_advance_settings_card.aucun_plafond")} onChange={(e) => setLimit(e.target.value)}
          aria-invalid={!limitValid} className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm" /></div>
      <Button size="sm" variant="outline" disabled={!limitValid || saveLimit.isPending || limitNumber === currentLimit}
        onClick={() => saveLimit.mutate(limitNumber, { onSuccess: () => setLimit(null) })}>{tr("hr:payroll_salary_advance_settings_card.enregistrer_le_plafond")}</Button>
      <p className="w-full text-xs text-muted-foreground">{tr("hr:payroll_salary_advance_settings_card.controle_a_la_demande_avances_en")}</p>
    </div>}
    {!canEdit && currentLimit != null && <p className="text-xs">{tr("hr:payroll_salary_advance_settings_card.plafond")}{" "}<strong>{currentLimit}{" "}{tr("hr:payroll_salary_advance_settings_card.du_salaire_de_base")}</strong></p>}
    {!options.length && <p className="text-xs text-muted-foreground">{tr("hr:payroll_salary_advance_settings_card.creez_d_abord_une_rubrique_de")}</p>}
    {current.isError && <p role="alert" className="text-xs text-destructive">{tr("hr:payroll_salary_advance_settings_card.lecture_du_parametrage_impossible")}</p>}
  </section>;
}
