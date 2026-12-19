import { useId, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useHrEmployeeNumberSettings, useSaveHrEmployeeNumberSettings } from "@/hooks/use-hr-data";
import { hrErrorMessage } from "@/lib/hr-error-message";

import { tr } from "@/i18n";
export function HrEmployeeNumberSettingsCard({ canManage }: { canManage: boolean }) {
  const designFieldId = useId();
  const query = useHrEmployeeNumberSettings();
  const save = useSaveHrEmployeeNumberSettings();
  const [prefix, setPrefix] = useState("EMP");
  const [includeYear, setIncludeYear] = useState(false);
  const [separator, setSeparator] = useState("-");
  const [width, setWidth] = useState("5");
  const [nextNumber, setNextNumber] = useState("1");
  const [defaultStatus, setDefaultStatus] = useState("active");

  useEffect(() => {
    const settings = query.data;
    if (!settings) return;
    setPrefix(settings.prefix);
    setIncludeYear(settings.include_year);
    setSeparator(settings.separator);
    setWidth(String(settings.number_width));
    setNextNumber(String(settings.next_number));
    setDefaultStatus(settings.default_status);
  }, [query.data]);

  const sample = `${prefix || "EMP"}${includeYear ? `${separator}${new Date().getUTCFullYear()}` : ""}${separator}${String(Number(nextNumber) || 1).padStart(Math.min(12, Math.max(1, Number(width) || 1)), "0")}`;
  return <section className="rounded-lg border border-border bg-card p-4 space-y-4">
    <div><h2 className="text-sm font-semibold">{tr("hr:hr_employee_number_settings_card.numerotation_des_matricules")}</h2><p className="mt-1 text-xs text-muted-foreground">{tr("hr:hr_employee_number_settings_card.la_sequence_est_attribuee_de_facon")}</p></div>
    {query.isError && <p role="alert" className="text-xs text-destructive">{tr("hr:hr_employee_number_settings_card.impossible_de_charger_les_reglages_de")}{hrErrorMessage(query.error) ? ` : ${hrErrorMessage(query.error)}` : "."}</p>}
    {query.isLoading ? <p className="text-xs text-muted-foreground">{tr("hr:hr_employee_number_settings_card.chargement")}</p> : <>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <div className="space-y-1"><Label htmlFor={`${designFieldId}-0`}>{tr("hr:hr_employee_number_settings_card.prefixe")}</Label><Input id={`${designFieldId}-0`} value={prefix} maxLength={24} disabled={!canManage} onChange={(e) => setPrefix(e.target.value)} /></div>
        <div className="space-y-1"><Label htmlFor={`${designFieldId}-1`}>{tr("hr:hr_employee_number_settings_card.separateur")}</Label><Input id={`${designFieldId}-1`} value={separator} maxLength={5} disabled={!canManage} onChange={(e) => setSeparator(e.target.value)} /></div>
        <div className="space-y-1"><Label htmlFor={`${designFieldId}-2`}>{tr("hr:hr_employee_number_settings_card.chiffres_minimum")}</Label><Input id={`${designFieldId}-2`} type="number" min="1" max="12" value={width} disabled={!canManage} onChange={(e) => setWidth(e.target.value)} /></div>
        <div className="space-y-1"><Label htmlFor={`${designFieldId}-3`}>{tr("hr:hr_employee_number_settings_card.prochain_numero")}</Label><Input id={`${designFieldId}-3`} type="number" min="1" value={nextNumber} disabled={!canManage} onChange={(e) => setNextNumber(e.target.value)} /></div>
        <div className="space-y-1"><Label htmlFor={`${designFieldId}-4`}>{tr("hr:hr_employee_number_settings_card.statut_par_defaut")}</Label><Input id={`${designFieldId}-4`} value={defaultStatus} maxLength={80} disabled={!canManage} onChange={(e) => setDefaultStatus(e.target.value)} /></div>
        <label className="flex items-center gap-2 pt-6 text-sm min-h-11"><input type="checkbox" checked={includeYear} disabled={!canManage} onChange={(e) => setIncludeYear(e.target.checked)} />{tr("hr:hr_employee_number_settings_card.inclure_l_annee_courante")}</label>
      </div>
      <p className="text-xs text-muted-foreground">{tr("hr:hr_employee_number_settings_card.apercu_du_prochain_matricule")}{" "}<strong className="font-mono text-foreground">{sample}</strong></p>
      {!canManage && <p className="text-xs text-muted-foreground">{tr("hr:hr_employee_number_settings_card.la_modification_exige_le_droit_central")}</p>}
      {canManage && <Button size="sm" disabled={save.isPending || !prefix.trim() || !defaultStatus.trim() || Number(width) < 1 || Number(width) > 12 || Number(nextNumber) < 1} onClick={() => save.mutate({ prefix: prefix.trim(), include_year: includeYear, separator, number_width: Number(width), next_number: Number(nextNumber), default_status: defaultStatus.trim() })}>{save.isPending ? tr("hr:hr_employee_number_settings_card.enregistrement") : tr("hr:hr_employee_number_settings_card.enregistrer_la_numerotation")}</Button>}
    </>}
  </section>;
}
