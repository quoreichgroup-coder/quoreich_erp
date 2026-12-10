import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { FieldSelect, MaintenancePage, formatDate, formatHours } from "@/components/maintenance/MaintenanceCommon";
import { maintenanceErrorMessage, useMaintenanceEquipment, useMaintenanceMutation } from "@/hooks/use-maintenance";
import {
  CRITICALITY_LABEL, NOTIFICATION_STATUS_LABEL, ORDER_STATUS_LABEL,
  type MaintenanceEquipment, type MaintenanceLocation, type MaintenanceSetup,
} from "@/lib/maintenance";

const STATUS_LABEL: Record<string, string> = { in_service: "En service", out_of_service: "Hors service", decommissioned: "Réformé" };

export default function MaintenanceMasterData() {
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") === "locations" ? "locations" : "equipment";
  return <MaintenancePage title="Données de base de maintenance"
    description="Les équipements viennent du registre Stocks → Matériel. Ici, rattachez-les à un emplacement fonctionnel, donnez leur criticité et consultez leur historique de maintenance.">
    {({ tenantId, setup }) => <Tabs value={tab} onValueChange={(value) => setParams({ tab: value }, { replace: true })}>
      <TabsList>
        <TabsTrigger value="equipment">Équipements</TabsTrigger>
        <TabsTrigger value="locations">Emplacements fonctionnels</TabsTrigger>
      </TabsList>
      <TabsContent value="equipment"><EquipmentTab tenantId={tenantId} setup={setup} /></TabsContent>
      <TabsContent value="locations"><LocationsTab tenantId={tenantId} setup={setup} /></TabsContent>
    </Tabs>}
  </MaintenancePage>;
}

function useSave(tenantId: string) {
  const mutation = useMaintenanceMutation(tenantId);
  return {
    busy: mutation.isPending,
    save: async (action: "save_object" | "save_location", data: Record<string, unknown>, done: string) => {
      try {
        await mutation.mutateAsync({ action, data });
        toast.success(done);
        return true;
      } catch (error) {
        toast.error(maintenanceErrorMessage(error));
        return false;
      }
    },
  };
}

function EquipmentTab({ tenantId, setup }: { tenantId: string; setup: MaintenanceSetup }) {
  const [editing, setEditing] = useState<MaintenanceEquipment | null>(null);
  const [history, setHistory] = useState<string | null>(null);
  const { save, busy } = useSave(tenantId);
  const canEdit = setup.permissions["maintenance.master_data"] === true;
  const locationName = (id: string | null) => setup.locations.find((l) => l.id === id)?.name ?? "—";
  return <Card>
    <CardHeader><CardTitle>Équipements</CardTitle></CardHeader>
    <CardContent className="overflow-x-auto">
      <Table>
        <TableHeader><TableRow>
          <TableHead>Code</TableHead><TableHead>Désignation</TableHead><TableHead>Emplacement fonctionnel</TableHead>
          <TableHead>Criticité</TableHead><TableHead>Statut technique</TableHead><TableHead className="text-right">Actions</TableHead>
        </TableRow></TableHeader>
        <TableBody>
          {setup.equipment.map((e) => <TableRow key={e.id}>
            <TableCell className="font-mono text-xs">{e.code}</TableCell>
            <TableCell>{e.name}{e.asset_code && <div className="text-xs text-muted-foreground">Immobilisation {e.asset_code}</div>}</TableCell>
            <TableCell>{locationName(e.functional_location_id)}</TableCell>
            <TableCell>{e.criticality ? CRITICALITY_LABEL[e.criticality] : "—"}</TableCell>
            <TableCell>{e.technical_status ? STATUS_LABEL[e.technical_status] : "Non décrit"}</TableCell>
            <TableCell className="space-x-1 whitespace-nowrap text-right">
              <Button size="sm" variant="outline" disabled={!canEdit} onClick={() => setEditing(e)}>Décrire</Button>
              <Button size="sm" variant="ghost" onClick={() => setHistory(e.id)}>Historique</Button>
            </TableCell>
          </TableRow>)}
          {setup.equipment.length === 0 && <TableRow><TableCell colSpan={6} className="text-center text-muted-foreground">
            Aucun équipement : enregistrez-les dans Stocks → Données de base → Matériel.</TableCell></TableRow>}
        </TableBody>
      </Table>
    </CardContent>
    {editing && <ObjectDialog setup={setup} equipment={editing} busy={busy} onClose={() => setEditing(null)}
      onSubmit={async (data) => { if (await save("save_object", data, "Équipement décrit")) setEditing(null); }} />}
    {history && <HistoryDialog tenantId={tenantId} id={history} onClose={() => setHistory(null)} />}
  </Card>;
}

function ObjectDialog({ setup, equipment, busy, onClose, onSubmit }: {
  setup: MaintenanceSetup; equipment: MaintenanceEquipment; busy: boolean; onClose: () => void;
  onSubmit: (data: Record<string, unknown>) => void;
}) {
  const [location, setLocation] = useState(equipment.functional_location_id ?? "");
  const [parent, setParent] = useState(equipment.parent_equipment_id ?? "");
  const [criticality, setCriticality] = useState<string>(equipment.criticality ?? "medium");
  const [status, setStatus] = useState(equipment.technical_status ?? "in_service");
  const parents = setup.equipment.filter((e) => e.id !== equipment.id && e.object_version > 0);
  return <Dialog open onOpenChange={(open) => !open && onClose()}>
    <DialogContent>
      <DialogHeader><DialogTitle>{equipment.code} — {equipment.name}</DialogTitle></DialogHeader>
      <div className="space-y-3">
        <FieldSelect id="eam-object-location" label="Emplacement fonctionnel" value={location} onChange={setLocation} placeholder="—"
          options={setup.locations.filter((l) => l.active).map((l) => ({ value: l.id, label: `${l.code} — ${l.name}` }))} />
        <FieldSelect id="eam-object-parent" label="Équipement parent" value={parent} onChange={setParent} placeholder="—"
          options={parents.map((e) => ({ value: e.id, label: `${e.code} — ${e.name}` }))} />
        <FieldSelect id="eam-object-criticality" label="Criticité" value={criticality} onChange={setCriticality}
          options={Object.entries(CRITICALITY_LABEL).map(([value, label]) => ({ value, label }))} />
        <FieldSelect id="eam-object-status" label="Statut technique" value={status} onChange={setStatus}
          options={Object.entries(STATUS_LABEL).map(([value, label]) => ({ value, label }))} />
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>Annuler</Button>
        <Button disabled={busy} onClick={() => onSubmit({
          equipment_id: equipment.id, expected_version: equipment.object_version, functional_location_id: location || null,
          parent_equipment_id: parent || null, criticality, technical_status: status,
        })}>Enregistrer</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}

function HistoryDialog({ tenantId, id, onClose }: { tenantId: string; id: string; onClose: () => void }) {
  const detail = useMaintenanceEquipment(tenantId, id);
  return <Dialog open onOpenChange={(open) => !open && onClose()}>
    <DialogContent className="max-w-2xl">
      <DialogHeader><DialogTitle>Historique de maintenance {detail.data?.equipment.code ?? ""}</DialogTitle></DialogHeader>
      {detail.isPending ? <p className="text-sm text-muted-foreground">Chargement…</p>
        : detail.error ? <p role="alert" className="text-sm text-destructive">{detail.error.message}</p>
        : <div className="max-h-[70vh] space-y-3 overflow-y-auto text-sm">
          <div><h3 className="font-semibold">Ordres de travail</h3>
            <ul>{detail.data!.orders.map((o) => <li key={o.id}>{o.number} · {o.title} · {ORDER_STATUS_LABEL[o.status]} ·
              {` ${formatHours(o.actual_hours)}`}</li>)}{detail.data!.orders.length === 0 && <li className="text-muted-foreground">Aucun.</li>}</ul></div>
          <div><h3 className="font-semibold">Notifications</h3>
            <ul>{detail.data!.notifications.map((n) => <li key={n.id}>{n.number} · {n.title} · {NOTIFICATION_STATUS_LABEL[n.status]} ·
              {` ${formatDate(n.reported_at)}`}</li>)}{detail.data!.notifications.length === 0 && <li className="text-muted-foreground">Aucune.</li>}</ul></div>
          <div><h3 className="font-semibold">Garde (Stocks)</h3>
            <ul>{detail.data!.custody.map((c, i) => <li key={i}>{String(c.occurred_on ?? "")} · {String(c.action ?? "")} ·
              {` ${String(c.actor_name ?? "")}`}</li>)}{detail.data!.custody.length === 0 && <li className="text-muted-foreground">Aucun mouvement.</li>}</ul></div>
        </div>}
    </DialogContent>
  </Dialog>;
}

function LocationsTab({ tenantId, setup }: { tenantId: string; setup: MaintenanceSetup }) {
  const [editing, setEditing] = useState<MaintenanceLocation | "new" | null>(null);
  const { save, busy } = useSave(tenantId);
  const canEdit = setup.permissions["maintenance.master_data"] === true;
  return <Card>
    <CardHeader className="flex flex-row items-center justify-between">
      <CardTitle>Emplacements fonctionnels</CardTitle>
      <Button disabled={!canEdit} onClick={() => setEditing("new")}>Nouvel emplacement</Button>
    </CardHeader>
    <CardContent className="overflow-x-auto">
      <Table>
        <TableHeader><TableRow><TableHead>Code</TableHead><TableHead>Nom</TableHead><TableHead>Parent</TableHead>
          <TableHead>État</TableHead><TableHead className="text-right">Actions</TableHead></TableRow></TableHeader>
        <TableBody>
          {setup.locations.map((l) => <TableRow key={l.id}>
            <TableCell className="font-mono text-xs">{l.code}</TableCell><TableCell>{l.name}</TableCell>
            <TableCell>{setup.locations.find((p) => p.id === l.parent_id)?.code ?? "—"}</TableCell>
            <TableCell><Badge variant="outline">{l.active ? "Actif" : "Inactif"}</Badge></TableCell>
            <TableCell className="text-right"><Button size="sm" variant="outline" disabled={!canEdit} onClick={() => setEditing(l)}>Modifier</Button></TableCell>
          </TableRow>)}
          {setup.locations.length === 0 && <TableRow><TableCell colSpan={5} className="text-center text-muted-foreground">Aucun emplacement.</TableCell></TableRow>}
        </TableBody>
      </Table>
    </CardContent>
    {editing && <LocationDialog setup={setup} location={editing === "new" ? null : editing} busy={busy} onClose={() => setEditing(null)}
      onSubmit={async (data) => { if (await save("save_location", data, "Emplacement enregistré")) setEditing(null); }} />}
  </Card>;
}

function LocationDialog({ setup, location, busy, onClose, onSubmit }: {
  setup: MaintenanceSetup; location: MaintenanceLocation | null; busy: boolean; onClose: () => void;
  onSubmit: (data: Record<string, unknown>) => void;
}) {
  const [code, setCode] = useState(location?.code ?? "");
  const [name, setName] = useState(location?.name ?? "");
  const [parent, setParent] = useState(location?.parent_id ?? "");
  const [active, setActive] = useState(location?.active ?? true);
  return <Dialog open onOpenChange={(open) => !open && onClose()}>
    <DialogContent>
      <DialogHeader><DialogTitle>{location ? `Emplacement ${location.code}` : "Nouvel emplacement fonctionnel"}</DialogTitle></DialogHeader>
      <div className="space-y-3">
        <div className="space-y-1"><Label htmlFor="eam-location-code">Code *</Label>
          <Input id="eam-location-code" value={code} maxLength={40} disabled={Boolean(location)} onChange={(e) => setCode(e.target.value)} /></div>
        <div className="space-y-1"><Label htmlFor="eam-location-name">Nom *</Label>
          <Input id="eam-location-name" value={name} maxLength={200} onChange={(e) => setName(e.target.value)} /></div>
        <FieldSelect id="eam-location-parent" label="Emplacement parent" value={parent} onChange={setParent} placeholder="—"
          options={setup.locations.filter((l) => l.id !== location?.id).map((l) => ({ value: l.id, label: `${l.code} — ${l.name}` }))} />
        <div className="flex items-center gap-2"><Switch id="eam-location-active" checked={active} onCheckedChange={setActive} />
          <Label htmlFor="eam-location-active">Actif</Label></div>
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>Annuler</Button>
        <Button disabled={busy || !code.trim() || !name.trim()} onClick={() => onSubmit(location
          ? { id: location.id, expected_version: location.version, name, parent_id: parent || null, active }
          : { code, name, parent_id: parent || null, active })}>Enregistrer</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
