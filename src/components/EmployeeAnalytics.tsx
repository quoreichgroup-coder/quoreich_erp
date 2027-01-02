import { localIsoDate } from "@/lib/locale-format";
import { AnalyticSelectors } from "@/components/AnalyticSelectors";
import { useAnalyticsSetup } from "@/hooks/use-analytics-setup";
import { useEmployeeAnalytics, useSetEmployeeAnalytics } from "@/hooks/use-hr-data";
import { replaceAxisValue } from "@/lib/employee-analytics";

import { tr } from "@/i18n";
/**
 * Ventilation analytique du salarié (V175) : une section par axe actif, enregistrée à chaque choix.
 * L'écriture de paie impute ses charges (rémunérations, charges patronales) sur ces sections.
 * Sans axe actif, rien ne s'affiche.
 */
export function EmployeeAnalytics({ employeeId, canEdit }: { employeeId: string; canEdit: boolean }) {
  const setup = useAnalyticsSetup();
  const current = useEmployeeAnalytics(employeeId);
  const save = useSetEmployeeAnalytics();
  if (!(setup.data?.axes ?? []).some((a) => a.active)) return null;

  const rows = current.data ?? [];
  const value = Object.fromEntries(rows.map((r) => [r.axis_id, r.value_id]));
  const today = localIsoDate();
  return (
    <section aria-label={tr("hr:employee_analytics.ventilation_analytique_du_salarie")} className="space-y-2 border-t border-border pt-3">
      <h3 className="text-xs font-medium">{tr("hr:employee_analytics.ventilation_analytique")}</h3>
      <p className="text-xs text-muted-foreground">{tr("hr:employee_analytics.les_charges_de_paie_de_ce")}</p>
      <AnalyticSelectors
        date={today}
        value={value}
        idPrefix="employee"
        disabled={!canEdit || save.isPending || current.isPending}
        onChange={(axisId, valueId) => save.mutate({ employeeId, valueIds: replaceAxisValue(rows, axisId, valueId) })}
      />
    </section>
  );
}
