import { useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { FieldSelect, MaintenancePage } from "@/components/maintenance/MaintenanceCommon";
import { MaintenanceAdvancedSettings } from "@/components/maintenance/MaintenanceAdvancedSettings";
import { MaintenanceTimeSettings } from "@/components/maintenance/MaintenanceTimeSettings";
import { MaintenanceAuditSettings } from "@/components/maintenance/MaintenanceAuditSettings";
import { MaintenanceCrews } from "@/components/maintenance/MaintenanceCrews";
import { maintenanceErrorMessage, useMaintenanceMutation } from "@/hooks/use-maintenance";
import { REFERENCE_KIND_LABEL, type MaintenanceSetup, type ReferenceKind } from "@/lib/maintenance";

import { tr } from "@/i18n";
import { useTranslation } from "react-i18next";
export default function MaintenanceSettings() {
  // Charge le catalogue Maintenance (suspend jusqu'au chargement) et rerend la page au changement de langue.
  useTranslation("maintenance");
  return <MaintenancePage title={tr("maintenance:settings.parametres_de_maintenance")}
    description={tr("maintenance:settings.separation_des_taches_controles_avant_cloture")}>
    {({ tenantId, setup }) => <Settings tenantId={tenantId} setup={setup} />}
  </MaintenancePage>;
}

function Settings({ tenantId, setup }: { tenantId: string; setup: MaintenanceSetup }) {
  const mutation = useMaintenanceMutation(tenantId);
  const canEdit = setup.permissions["maintenance.settings"] === true;
  const [secondPerson, setSecondPerson] = useState(setup.settings.release_second_person);
  const [kind, setKind] = useState<ReferenceKind>("symptom");
  const [code, setCode] = useState("");
  const [label, setLabel] = useState("");
  const run = async (action: "save_settings" | "save_reference", data: Record<string, unknown>, done: string) => {
    try {
      await mutation.mutateAsync({ action, data });
      toast.success(done);
      return true;
    } catch (error) {
      toast.error(maintenanceErrorMessage(error));
      return false;
    }
  };
  return <div className="grid gap-4 lg:grid-cols-2">
    <Card>
      <CardHeader><CardTitle>{tr("maintenance:settings.liberation_des_ordres")}</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        <div className="flex items-center gap-2">
          <Switch id="eam-settings-sod" checked={secondPerson} disabled={!canEdit} onCheckedChange={setSecondPerson} />
          <Label htmlFor="eam-settings-sod">{tr("maintenance:settings.l_auteur_d_un_ordre_ne_peut_pas_le_liberer")}</Label>
        </div>
        {!canEdit && <p className="text-sm text-muted-foreground">{tr("maintenance:settings.le_droit_parametrer_la_maintenance_est_requis")}</p>}
        <Button size="sm" disabled={!canEdit || mutation.isPending || secondPerson === setup.settings.release_second_person}
          onClick={() => run("save_settings", { release_second_person: secondPerson, expected_version: setup.settings.version },
            tr("maintenance:messages.parametres_enregistres"))}>{tr("maintenance:settings.enregistrer")}</Button>
        <p className="text-xs text-muted-foreground">{tr("maintenance:settings.activation_du_module")} <Link className="underline" to="/admin/modules">{tr("maintenance:settings.administration_modules")}</Link>.</p>
      </CardContent>
    </Card>
    <Card>
      <CardHeader><CardTitle>{tr("maintenance:settings.referentiels")}</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        <div className="grid gap-2 sm:grid-cols-[10rem_7rem_1fr_auto] sm:items-end">
          <FieldSelect id="eam-ref-kind" label={tr("maintenance:settings.type")} value={kind} onChange={(v) => setKind(v as ReferenceKind)} disabled={!canEdit}
            options={Object.entries(REFERENCE_KIND_LABEL).map(([value, text]) => ({ value, label: text }))} />
          <div className="space-y-1"><Label htmlFor="eam-ref-code">{tr("maintenance:settings.code")}</Label>
            <Input id="eam-ref-code" value={code} maxLength={30} disabled={!canEdit} onChange={(e) => setCode(e.target.value)} /></div>
          <div className="space-y-1"><Label htmlFor="eam-ref-label">{tr("maintenance:settings.libelle")}</Label>
            <Input id="eam-ref-label" value={label} maxLength={200} disabled={!canEdit} onChange={(e) => setLabel(e.target.value)} /></div>
          <Button disabled={!canEdit || mutation.isPending || !code.trim() || !label.trim()} onClick={async () => {
            if (await run("save_reference", { kind, code, label }, tr("maintenance:messages.reference_ajoutee"))) { setCode(""); setLabel(""); }
          }}>{tr("maintenance:settings.ajouter")}</Button>
        </div>
        <Table aria-label={tr("maintenance:settings.referentiels")}>
          <TableHeader><TableRow><TableHead>{tr("maintenance:settings.type")}</TableHead><TableHead>{tr("maintenance:settings.code")}</TableHead><TableHead>{tr("maintenance:settings.libelle")}</TableHead>
            <TableHead className="text-right">{tr("maintenance:settings.etat")}</TableHead></TableRow></TableHeader>
          <TableBody>
            {setup.references.map((r) => <TableRow key={r.id}>
              <TableCell>{REFERENCE_KIND_LABEL[r.kind]}</TableCell><TableCell className="font-mono text-xs">{r.code}</TableCell>
              <TableCell>{r.label}</TableCell>
              <TableCell className="text-right"><Button size="sm" variant="ghost" disabled={!canEdit || mutation.isPending}
                onClick={() => run("save_reference", { id: r.id, expected_version: r.version, label: r.label, active: !r.active },
                  r.active ? tr("maintenance:messages.reference_desactivee") : tr("maintenance:messages.reference_reactivee"))}>
                <Badge variant="outline">{r.active ? tr("maintenance:settings.active") : tr("maintenance:settings.inactive")}</Badge></Button></TableCell>
            </TableRow>)}
            {setup.references.length === 0 && <TableRow><TableCell colSpan={4} className="text-center text-muted-foreground">
              {tr("maintenance:settings.aucune_reference_rien_n_est_prerempli_ajoutez")}</TableCell></TableRow>}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
    <MaintenanceAdvancedSettings tenantId={tenantId} setup={setup} />
    <MaintenanceTimeSettings key={setup.settings.version} tenantId={tenantId} setup={setup} />
    <MaintenanceAuditSettings key={`audit-${setup.settings.version}`} tenantId={tenantId} setup={setup} />
    <MaintenanceCrews key={`crews-${setup.settings.version}`} tenantId={tenantId} setup={setup} />
  </div>;
}
