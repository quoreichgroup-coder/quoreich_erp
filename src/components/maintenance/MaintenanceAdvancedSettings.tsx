import { useSearchParams } from "react-router-dom";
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
 * main-d'œuvre (la base exige aussi le droit « accounting.chart » pour l'activer).
 * V479 : les comptes sont des rôles comptables, choisis dans la rubrique « Comptabilisation ». Ils sont montrés ici sans
 * être renvoyés : une carte restée ouverte ne peut donc pas remplacer un compte changé ailleurs.
 */
export function MaintenanceAdvancedSettings({ tenantId, setup }: { tenantId: string; setup: MaintenanceSetup }) {
  const { run, busy } = useMaintenanceRun(tenantId);
  const [, setParams] = useSearchParams();
  const zone = useUnsavedZone();
  const s = setup.settings;
  const canEdit = setup.permissions["maintenance.settings"] === true;
  const accounts = useGLAccounts();
  const [checks, setChecks] = useState(s.checks_required_for_final ?? true);
  const [assigneeOnly, setAssigneeOnly] = useState(s.assignee_only_confirms ?? false);
  const [horizon, setHorizon] = useState(String(s.default_call_horizon_days ?? 14));
  const [tolerance, setTolerance] = useState(String(s.preventive_tolerance_days ?? 0));
  const [post, setPost] = useState(s.post_labour_cost ?? false);
  const [timing, setTiming] = useState<string>(s.labour_posting_timing ?? "confirmation");
  const accountsReady = Boolean(s.labour_expense_account_id && s.labour_absorption_account_id);
  const days = (v: string) => /^\d{1,3}$/.test(v) && Number(v) <= 365;
  const valid = days(horizon) && days(tolerance) && (!post || accountsReady);
  const accountName = (id: string | null | undefined, none: string) => {
    const a = id ? (accounts.data ?? []).find((x) => x.id === id) : undefined;
    return a ? `${a.code} — ${a.name}` : id ? "…" : none;
  };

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
          {!accountsReady && <p className="text-xs text-destructive" role="status">{tr("maintenance:advanced_settings.accounts_required")}</p>}
          <FieldSelect id="eam-settings-labour-timing" label={tr("maintenance:audit.labour_timing")} value={timing} onChange={setTiming}
            disabled={!canEdit} options={[
              { value: "confirmation", label: tr("maintenance:audit.labour_timing_confirmation") },
              { value: "financial_close", label: tr("maintenance:audit.labour_timing_close") }]} />
        </>}
        <dl className="space-y-1 text-xs" data-testid="eam-settings-accounts">
          {([["compte_de_charge", s.labour_expense_account_id, "—"], ["compte_de_contrepartie_production_immobilisee", s.labour_absorption_account_id, "—"],
            ["compte_des_pieces_consommees_par_les_ordres", s.parts_consumption_account_id, tr("maintenance:advanced_settings.variation_de_stock_par_defaut")]] as const)
            .map(([label, id, none]) => <div key={label} className="flex flex-wrap gap-x-2">
              <dt className="text-muted-foreground">{tr(`maintenance:advanced_settings.${label}`)}</dt><dd>{accountName(id, none)}</dd></div>)}
        </dl>
        {/* Un bouton, pas un lien : changer d'onglet garde la saisie, la garde de sortie n'a donc rien à demander. */}
        <Button type="button" variant="link" size="sm" className="h-auto p-0 text-xs" onClick={() => setParams({ tab: "posting" }, { replace: true })}>
          {tr("maintenance:advanced_settings.edit_accounts")}</Button>
        <p className="text-xs text-muted-foreground">{tr("maintenance:advanced_settings.la_section_analytique_de_l_ordre_est_reportee")}</p>
      </div>
      <div className="md:col-span-2">
        {!canEdit && <p className="mb-2 text-sm text-muted-foreground">{tr("maintenance:advanced_settings.le_droit_parametrer_la_maintenance_est_requis")}</p>}
        <Button size="sm" disabled={!canEdit || busy || !valid} onClick={async () => { if (await run("save_settings", {
          checks_required_for_final: checks, assignee_only_confirms: assigneeOnly, default_call_horizon_days: Number(horizon), preventive_tolerance_days: Number(tolerance),
          post_labour_cost: post, labour_posting_timing: timing, expected_version: s.version,
        }, tr("maintenance:messages.parametres_enregistres"))) zone.saved(); }}>{tr("maintenance:advanced_settings.enregistrer_le_preventif_et_la_comptabilisation")}</Button>
      </div>
    </CardContent>
  </Card>;
}
