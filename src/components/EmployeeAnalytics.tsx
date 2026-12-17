import { AnalyticSelectors } from "@/components/AnalyticSelectors";
import { useAnalyticsSetup } from "@/hooks/use-analytics-setup";
import { useEmployeeAnalytics, useSetEmployeeAnalytics } from "@/hooks/use-hr-data";
import { replaceAxisValue } from "@/lib/employee-analytics";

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
  const today = new Date().toISOString().slice(0, 10);
  return (
    <section aria-label="Ventilation analytique du salarié" className="space-y-2 border-t border-border pt-3">
      <h3 className="text-xs font-medium">Ventilation analytique</h3>
      <p className="text-xs text-muted-foreground">Les charges de paie de ce salarié sont imputées sur ces sections lors de la comptabilisation.</p>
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
