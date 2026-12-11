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
import { maintenanceErrorMessage, useMaintenanceMutation } from "@/hooks/use-maintenance";
import { REFERENCE_KIND_LABEL, type MaintenanceSetup, type ReferenceKind } from "@/lib/maintenance";

export default function MaintenanceSettings() {
  return <MaintenancePage title="Paramètres de maintenance"
    description="Séparation des tâches, contrôles avant clôture, préventif, comptabilisation de la main-d'œuvre et référentiels de la société. Les droits « maintenance.* » s'attribuent dans Paramètres → Rôles et autorisations.">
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
      <CardHeader><CardTitle>Libération des ordres</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        <div className="flex items-center gap-2">
          <Switch id="eam-settings-sod" checked={secondPerson} disabled={!canEdit} onCheckedChange={setSecondPerson} />
          <Label htmlFor="eam-settings-sod">L'auteur d'un ordre ne peut pas le libérer (séparation des tâches)</Label>
        </div>
        {!canEdit && <p className="text-sm text-muted-foreground">Le droit « Paramétrer la maintenance » est requis.</p>}
        <Button size="sm" disabled={!canEdit || mutation.isPending || secondPerson === setup.settings.release_second_person}
          onClick={() => run("save_settings", { release_second_person: secondPerson, expected_version: setup.settings.version },
            "Paramètres enregistrés")}>Enregistrer</Button>
        <p className="text-xs text-muted-foreground">Activation du module : <Link className="underline" to="/admin/modules">Administration → Modules</Link>.</p>
      </CardContent>
    </Card>
    <Card>
      <CardHeader><CardTitle>Référentiels</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        <div className="grid gap-2 sm:grid-cols-[10rem_7rem_1fr_auto] sm:items-end">
          <FieldSelect id="eam-ref-kind" label="Type" value={kind} onChange={(v) => setKind(v as ReferenceKind)} disabled={!canEdit}
            options={Object.entries(REFERENCE_KIND_LABEL).map(([value, text]) => ({ value, label: text }))} />
          <div className="space-y-1"><Label htmlFor="eam-ref-code">Code</Label>
            <Input id="eam-ref-code" value={code} maxLength={30} disabled={!canEdit} onChange={(e) => setCode(e.target.value)} /></div>
          <div className="space-y-1"><Label htmlFor="eam-ref-label">Libellé</Label>
            <Input id="eam-ref-label" value={label} maxLength={200} disabled={!canEdit} onChange={(e) => setLabel(e.target.value)} /></div>
          <Button disabled={!canEdit || mutation.isPending || !code.trim() || !label.trim()} onClick={async () => {
            if (await run("save_reference", { kind, code, label }, "Référence ajoutée")) { setCode(""); setLabel(""); }
          }}>Ajouter</Button>
        </div>
        <Table aria-label="Référentiels">
          <TableHeader><TableRow><TableHead>Type</TableHead><TableHead>Code</TableHead><TableHead>Libellé</TableHead>
            <TableHead className="text-right">État</TableHead></TableRow></TableHeader>
          <TableBody>
            {setup.references.map((r) => <TableRow key={r.id}>
              <TableCell>{REFERENCE_KIND_LABEL[r.kind]}</TableCell><TableCell className="font-mono text-xs">{r.code}</TableCell>
              <TableCell>{r.label}</TableCell>
              <TableCell className="text-right"><Button size="sm" variant="ghost" disabled={!canEdit || mutation.isPending}
                onClick={() => run("save_reference", { id: r.id, expected_version: r.version, label: r.label, active: !r.active },
                  r.active ? "Référence désactivée" : "Référence réactivée")}>
                <Badge variant="outline">{r.active ? "Active" : "Inactive"}</Badge></Button></TableCell>
            </TableRow>)}
            {setup.references.length === 0 && <TableRow><TableCell colSpan={4} className="text-center text-muted-foreground">
              Aucune référence : rien n'est prérempli, ajoutez celles de la société.</TableCell></TableRow>}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
    <MaintenanceAdvancedSettings tenantId={tenantId} setup={setup} />
    <MaintenanceTimeSettings key={setup.settings.version} tenantId={tenantId} setup={setup} />
  </div>;
}
