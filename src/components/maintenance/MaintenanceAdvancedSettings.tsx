import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { FieldSelect } from "@/components/maintenance/MaintenanceCommon";
import { TextField } from "@/components/maintenance/MaintenanceForms";
import { useGLAccounts } from "@/hooks/use-gl-data";
import { useMaintenanceRun } from "@/hooks/use-maintenance";
import type { MaintenanceSetup } from "@/lib/maintenance";

import { useUnsavedZone } from "@/components/maintenance/common/unsaved";
import { tr } from "@/i18n";
/**
 * Paramètres V267 / V269 : contrôles avant clôture, horizon d'appel et tolérance du préventif, comptabilisation du coût de
 * main-d'œuvre (deux comptes distincts ; la base exige aussi le droit « accounting.chart » pour l'activer).
 * V350 : compte des pièces sorties pour un ordre (vide = variation de stock) ; la section de l'ordre suit la charge.
 */
export function MaintenanceAdvancedSettings({ tenantId, setup }: { tenantId: string; setup: MaintenanceSetup }) {
  const { run, busy } = useMaintenanceRun(tenantId);
  const zone = useUnsavedZone();
  const s = setup.settings;
  const canEdit = setup.permissions["maintenance.settings"] === true;
  const accounts = useGLAccounts();
  const [checks, setChecks] = useState(s.checks_required_for_final ?? true);
  const [assigneeOnly, setAssigneeOnly] = useState(s.assignee_only_confirms ?? false);
  const [horizon, setHorizon] = useState(String(s.default_call_horizon_days ?? 14));
  const [tolerance, setTolerance] = useState(String(s.preventive_tolerance_days ?? 0));
  const [post, setPost] = useState(s.post_labour_cost ?? false);
  const [expense, setExpense] = useState(s.labour_expense_account_id ?? "");
  const [absorption, setAbsorption] = useState(s.labour_absorption_account_id ?? "");
  const [parts, setParts] = useState(s.parts_consumption_account_id ?? "");
  const [timing, setTiming] = useState<string>(s.labour_posting_timing ?? "confirmation");
  const days = (v: string) => /^\d{1,3}$/.test(v) && Number(v) <= 365;
  const valid = days(horizon) && days(tolerance) && (!post || (expense && absorption && expense !== absorption));
  const options = (accounts.data ?? []).filter((a) => a.is_active)
    .map((a) => ({ value: a.id, label: `${a.code} — ${a.name}` }));

  return <Card className="lg:col-span-2">
    <CardHeader><CardTitle>{tr("maintenance:advanced_settings.preventif_cloture_et_comptabilisation")}</CardTitle></CardHeader>
    <CardContent className="grid gap-4 md:grid-cols-2">
      <div className="space-y-3">
        <div className="flex items-center gap-2">
          <Switch id="eam-settings-checks" checked={checks} disabled={!canEdit} onCheckedChange={setChecks} />
          <Label htmlFor="eam-settings-checks">{tr("maintenance:advanced_settings.controles_de_fin_d_intervention_obligatoires")}</Label>
        </div>
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Switch id="eam-settings-assignee-only" checked={assigneeOnly} disabled={!canEdit} onCheckedChange={setAssigneeOnly}
              aria-describedby="eam-settings-assignee-only-hint" />
            <Label htmlFor="eam-settings-assignee-only">{tr("maintenance:technicians.setting_assignee_only")}</Label>
          </div>
          <p id="eam-settings-assignee-only-hint" className="text-xs text-muted-foreground">{tr("maintenance:technicians.setting_assignee_only_hint")}</p>
        </div>
        <TextField id="eam-settings-horizon" label={tr("maintenance:advanced_settings.horizon_d_appel_par_defaut_jours")} value={horizon} onChange={setHorizon}
          type="number" min="0" disabled={!canEdit} />
        <TextField id="eam-settings-tolerance" label={tr("maintenance:advanced_settings.tolerance_du_preventif_jours")} value={tolerance} onChange={setTolerance}
          type="number" min="0" disabled={!canEdit} />
      </div>
      <div className="space-y-3">
        <div className="flex items-center gap-2">
          <Switch id="eam-settings-post" checked={post} disabled={!canEdit} onCheckedChange={setPost} />
          <Label htmlFor="eam-settings-post">{tr("maintenance:advanced_settings.comptabiliser_le_cout_de_main_d_uvre_a_la")}</Label>
        </div>
        {post && <>
          <FieldSelect id="eam-settings-expense" label={tr("maintenance:advanced_settings.compte_de_charge")} value={expense} onChange={setExpense}
            placeholder={tr("maintenance:advanced_settings.choisir")} options={options} disabled={!canEdit} />
          <FieldSelect id="eam-settings-absorption" label={tr("maintenance:advanced_settings.compte_de_contrepartie_production_immobilisee")}
            value={absorption} onChange={setAbsorption} placeholder={tr("maintenance:advanced_settings.choisir")} options={options} disabled={!canEdit} />
          <FieldSelect id="eam-settings-labour-timing" label={tr("maintenance:audit.labour_timing")} value={timing} onChange={setTiming}
            disabled={!canEdit} options={[
              { value: "confirmation", label: tr("maintenance:audit.labour_timing_confirmation") },
              { value: "financial_close", label: tr("maintenance:audit.labour_timing_close") }]} />
          {expense && expense === absorption && <p className="text-xs text-destructive">{tr("maintenance:advanced_settings.les_deux_comptes_doivent_etre_distincts")}</p>}
        </>}
        <FieldSelect id="eam-settings-parts" label={tr("maintenance:advanced_settings.compte_des_pieces_consommees_par_les_ordres")} value={parts} onChange={setParts}
          placeholder={tr("maintenance:advanced_settings.variation_de_stock_par_defaut")} options={options} disabled={!canEdit} />
        <p className="text-xs text-muted-foreground">{tr("maintenance:advanced_settings.la_section_analytique_de_l_ordre_est_reportee")}</p>
      </div>
      <div className="md:col-span-2">
        {!canEdit && <p className="mb-2 text-sm text-muted-foreground">{tr("maintenance:advanced_settings.le_droit_parametrer_la_maintenance_est_requis")}</p>}
        <Button size="sm" disabled={!canEdit || busy || !valid} onClick={async () => { if (await run("save_settings", {
          checks_required_for_final: checks, assignee_only_confirms: assigneeOnly, default_call_horizon_days: Number(horizon), preventive_tolerance_days: Number(tolerance),
          post_labour_cost: post, labour_expense_account_id: post ? expense : (s.labour_expense_account_id ?? null),
          labour_absorption_account_id: post ? absorption : (s.labour_absorption_account_id ?? null), labour_posting_timing: timing,
          parts_consumption_account_id: parts || null, expected_version: s.version,
        }, tr("maintenance:messages.parametres_enregistres"))) zone.saved(); }}>{tr("maintenance:advanced_settings.enregistrer_le_preventif_et_la_comptabilisation")}</Button>
      </div>
    </CardContent>
  </Card>;
}
