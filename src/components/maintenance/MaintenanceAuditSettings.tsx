import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { FieldSelect } from "@/components/maintenance/MaintenanceCommon";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { TextField } from "@/components/maintenance/MaintenanceForms";
import { useMaintenanceRun } from "@/hooks/use-maintenance";
import { CRITICALITY_LABEL, criticalityLabel, PRIORITY_LABEL, type MaintenanceSetup, type PriorityByClass } from "@/lib/maintenance";

import { useUnsavedZone } from "@/components/maintenance/common/unsaved";
import { tr } from "@/i18n";
/**
 * Paramètres V400 / V401 (audit du 20/12/2026) : calcul préventif automatique, tolérance de sortie au-delà du prévu
 * (vide = aucune limite), conservation des réponses de rejeu, disponibilité des équipements sans panne, section
 * analytique exigée avant la première sortie. Chaque valeur par défaut garde le comportement antérieur.
 */
export function MaintenanceAuditSettings({ tenantId, setup }: { tenantId: string; setup: MaintenanceSetup }) {
  const { run, busy } = useMaintenanceRun(tenantId);
  const zone = useUnsavedZone();
  const s = setup.settings;
  const canEdit = setup.permissions["maintenance.settings"] === true;
  const [auto, setAuto] = useState(s.auto_scheduling ?? true);
  const [tolerance, setTolerance] = useState(s.over_issue_tolerance_pct == null ? "" : String(s.over_issue_tolerance_pct));
  const [retention, setRetention] = useState(String(s.request_retention_days ?? 90));
  const [failureFree, setFailureFree] = useState(s.availability_includes_failure_free ?? false);
  const [analytics, setAnalytics] = useState(s.analytics_required_before_issue ?? false);
  const [closeBreakdown, setCloseBreakdown] = useState<string>(s.close_breakdown_mode ?? "warn");
  const [financeEnd, setFinanceEnd] = useState(s.finance_breakdown_end ?? true);
  const [alerts, setAlerts] = useState<string>(s.alert_notices ?? "breakdown");
  const [priorities, setPriorities] = useState(s.priority_by_class);
  const toleranceText = tolerance.trim().replace(",", ".");
  const toleranceOk = toleranceText === "" || (/^\d{1,4}(\.\d{1,2})?$/.test(toleranceText) && Number(toleranceText) <= 1000);
  const retentionOk = /^\d{1,4}$/.test(retention) && Number(retention) >= 7 && Number(retention) <= 3650;

  return <Card className="lg:col-span-2">
    <CardHeader><CardTitle>{tr("maintenance:audit.settings_title")}</CardTitle></CardHeader>
    <CardContent className="space-y-3">
      {!canEdit && <p className="text-sm text-muted-foreground">{tr("maintenance:advanced_settings.le_droit_parametrer_la_maintenance_est_requis")}</p>}
      <div className="flex items-center gap-2"><Switch id="eam-audit-auto" checked={auto} onCheckedChange={setAuto} disabled={!canEdit} />
        <Label htmlFor="eam-audit-auto">{tr("maintenance:audit.auto_scheduling")}</Label></div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <TextField id="eam-audit-tolerance" label={tr("maintenance:audit.over_issue_tolerance")} value={tolerance} onChange={setTolerance}
            disabled={!canEdit} />
          <p className="mt-1 text-xs text-muted-foreground">{tr("maintenance:audit.over_issue_hint")}</p>
        </div>
        <TextField id="eam-audit-retention" label={tr("maintenance:audit.request_retention")} value={retention} onChange={setRetention}
          disabled={!canEdit} />
      </div>
      <div className="flex items-center gap-2"><Switch id="eam-audit-failure-free" checked={failureFree} onCheckedChange={setFailureFree}
        disabled={!canEdit} /><Label htmlFor="eam-audit-failure-free">{tr("maintenance:audit.availability_failure_free")}</Label></div>
      <div className="flex items-center gap-2"><Switch id="eam-audit-analytics" checked={analytics} onCheckedChange={setAnalytics}
        disabled={!canEdit} /><Label htmlFor="eam-audit-analytics">{tr("maintenance:audit.analytics_before_issue")}</Label></div>
      <div className="grid gap-3 border-t pt-3 sm:grid-cols-2">
        <FieldSelect id="eam-audit-alerts" label={tr("maintenance:audit.alert_notices")} value={alerts} onChange={setAlerts} disabled={!canEdit}
          options={(["off", "breakdown", "all"] as const).map((v) => ({ value: v, label: tr(`maintenance:audit.alert_${v}`) }))} />
        <FieldSelect id="eam-audit-close-breakdown" label={tr("maintenance:audit.close_breakdown")} value={closeBreakdown} onChange={setCloseBreakdown} disabled={!canEdit}
          options={(["off", "warn", "block"] as const).map((v) => ({ value: v, label: tr(`maintenance:audit.close_${v}`) }))} />
      </div>
      <div className="flex items-center gap-2"><Switch id="eam-audit-finance-end" checked={financeEnd} onCheckedChange={setFinanceEnd}
        disabled={!canEdit} /><Label htmlFor="eam-audit-finance-end">{tr("maintenance:audit.finance_breakdown_end")}</Label></div>
      {priorities && (["stopped", "running"] as const).map((state) => <fieldset key={state} className="grid gap-3 sm:grid-cols-4" disabled={!canEdit}>
        <legend className="pb-1 text-sm font-medium">{tr(`maintenance:audit.priority_${state}`)}</legend>
        {(["high", "medium", "low", "none"] as const).map((level) => <FieldSelect key={level} id={`eam-audit-${state}-${level}`} disabled={!canEdit}
          label={level === "none" ? criticalityLabel(null) : CRITICALITY_LABEL[level]} value={priorities[state][level]}
          onChange={(v) => setPriorities({ ...priorities, [state]: { ...priorities[state], [level]: v as PriorityByClass["running"]["high"] } })}
          options={(["low", "medium", "high"] as const).map((v) => ({ value: v, label: PRIORITY_LABEL[v] }))} />)}</fieldset>)}
      <Button size="sm" disabled={!canEdit || busy || !toleranceOk || !retentionOk} onClick={async () => { if (await run("save_settings", {
        auto_scheduling: auto, over_issue_tolerance_pct: toleranceText === "" ? null : Number(toleranceText),
        request_retention_days: Number(retention), availability_includes_failure_free: failureFree,
        analytics_required_before_issue: analytics, close_breakdown_mode: closeBreakdown, finance_breakdown_end: financeEnd, alert_notices: alerts,
        ...(priorities ? { priority_by_class: priorities } : {}), expected_version: s.version,
      }, tr("maintenance:messages.parametres_enregistres"))) zone.saved(); }}>{tr("maintenance:audit.save_settings")}</Button>
    </CardContent>
  </Card>;
}
