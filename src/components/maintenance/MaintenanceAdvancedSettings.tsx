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

/**
 * Paramètres V267 / V269 : contrôles avant clôture, horizon d'appel et tolérance du préventif, comptabilisation du coût de
 * main-d'œuvre (deux comptes distincts ; la base exige aussi le droit « accounting.chart » pour l'activer).
 * V350 : compte des pièces sorties pour un ordre (vide = variation de stock) ; la section de l'ordre suit la charge.
 */
export function MaintenanceAdvancedSettings({ tenantId, setup }: { tenantId: string; setup: MaintenanceSetup }) {
  const { run, busy } = useMaintenanceRun(tenantId);
  const s = setup.settings;
  const canEdit = setup.permissions["maintenance.settings"] === true;
  const accounts = useGLAccounts();
  const [checks, setChecks] = useState(s.checks_required_for_final ?? true);
  const [horizon, setHorizon] = useState(String(s.default_call_horizon_days ?? 14));
  const [tolerance, setTolerance] = useState(String(s.preventive_tolerance_days ?? 0));
  const [post, setPost] = useState(s.post_labour_cost ?? false);
  const [expense, setExpense] = useState(s.labour_expense_account_id ?? "");
  const [absorption, setAbsorption] = useState(s.labour_absorption_account_id ?? "");
  const [parts, setParts] = useState(s.parts_consumption_account_id ?? "");
  const days = (v: string) => /^\d{1,3}$/.test(v) && Number(v) <= 365;
  const valid = days(horizon) && days(tolerance) && (!post || (expense && absorption && expense !== absorption));
  const options = (accounts.data ?? []).filter((a) => a.is_active)
    .map((a) => ({ value: a.id, label: `${a.code} — ${a.name}` }));

  return <Card className="lg:col-span-2">
    <CardHeader><CardTitle>Préventif, clôture et comptabilisation</CardTitle></CardHeader>
    <CardContent className="grid gap-4 md:grid-cols-2">
      <div className="space-y-3">
        <div className="flex items-center gap-2">
          <Switch id="eam-settings-checks" checked={checks} disabled={!canEdit} onCheckedChange={setChecks} />
          <Label htmlFor="eam-settings-checks">Contrôles de fin d'intervention obligatoires avant la clôture technique</Label>
        </div>
        <TextField id="eam-settings-horizon" label="Horizon d'appel par défaut (jours)" value={horizon} onChange={setHorizon}
          type="number" min="0" disabled={!canEdit} />
        <TextField id="eam-settings-tolerance" label="Tolérance du préventif (jours)" value={tolerance} onChange={setTolerance}
          type="number" min="0" disabled={!canEdit} />
      </div>
      <div className="space-y-3">
        <div className="flex items-center gap-2">
          <Switch id="eam-settings-post" checked={post} disabled={!canEdit} onCheckedChange={setPost} />
          <Label htmlFor="eam-settings-post">Comptabiliser le coût de main-d'œuvre à la clôture financière</Label>
        </div>
        {post && <>
          <FieldSelect id="eam-settings-expense" label="Compte de charge" value={expense} onChange={setExpense}
            placeholder="— Choisir —" options={options} disabled={!canEdit} />
          <FieldSelect id="eam-settings-absorption" label="Compte de contrepartie (production immobilisée ou transfert)"
            value={absorption} onChange={setAbsorption} placeholder="— Choisir —" options={options} disabled={!canEdit} />
          {expense && expense === absorption && <p className="text-xs text-destructive">Les deux comptes doivent être distincts.</p>}
        </>}
        <FieldSelect id="eam-settings-parts" label="Compte des pièces consommées par les ordres" value={parts} onChange={setParts}
          placeholder="Variation de stock (par défaut)" options={options} disabled={!canEdit} />
        <p className="text-xs text-muted-foreground">La section analytique de l'ordre est reportée sur la charge.</p>
      </div>
      <div className="md:col-span-2">
        {!canEdit && <p className="mb-2 text-sm text-muted-foreground">Le droit « Paramétrer la maintenance » est requis.</p>}
        <Button size="sm" disabled={!canEdit || busy || !valid} onClick={() => run("save_settings", {
          checks_required_for_final: checks, default_call_horizon_days: Number(horizon), preventive_tolerance_days: Number(tolerance),
          post_labour_cost: post, labour_expense_account_id: post ? expense : (s.labour_expense_account_id ?? null),
          labour_absorption_account_id: post ? absorption : (s.labour_absorption_account_id ?? null),
          parts_consumption_account_id: parts || null, expected_version: s.version,
        }, "Paramètres enregistrés")}>Enregistrer le préventif et la comptabilisation</Button>
      </div>
    </CardContent>
  </Card>;
}
