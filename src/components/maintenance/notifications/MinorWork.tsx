import { useState } from "react";
import { Button } from "@/components/ui/button";
import { DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { FieldSelect } from "@/components/maintenance/MaintenanceCommon";
import { TextField } from "@/components/maintenance/MaintenanceForms";
import { useRun } from "@/components/maintenance/common/lists";
import { DialogError, GuardedCancel, GuardedDialog } from "@/components/maintenance/common/unsaved";
import { parseAmount, toLocalInput, type MaintenanceSetup } from "@/lib/maintenance";
import { tr } from "@/i18n";

const t = (key: string) => tr(`maintenance:quick_work.${key}`);

/** V486 : travail mineur déjà fait, consigné sans ordre. Le bouton et sa fenêtre servent aux avis et à « Mes travaux ». */
export function MinorWorkButton({ tenantId, setup }: { tenantId: string; setup: MaintenanceSetup }) {
  const [open, setOpen] = useState(false);
  const allowed = setup.permissions["maintenance.execute"] === true && setup.permissions["maintenance.notify"] === true;
  if (!allowed) return null;
  return <>
    <Button variant="outline" className="max-md:min-h-11" disabled={setup.equipment.length === 0} onClick={() => setOpen(true)}>{t("minor_button")}</Button>
    {open && <MinorWorkDialog tenantId={tenantId} setup={setup} onClose={() => setOpen(false)} />}
  </>;
}

function MinorWorkDialog({ tenantId, setup, onClose }: { tenantId: string; setup: MaintenanceSetup; onClose: () => void }) {
  const { run, busy } = useRun(tenantId);
  const today = toLocalInput(new Date().toISOString()).slice(0, 10);
  const [equipment, setEquipment] = useState("");
  const [title, setTitle] = useState("");
  const [done, setDone] = useState("");
  const [day, setDay] = useState(today);
  const [hours, setHours] = useState("");
  const amount = parseAmount(hours);
  const ready = equipment !== "" && title.trim() !== "" && done.trim() !== "" && day !== "" && day <= today && amount !== null && amount > 0 && amount <= 24;
  return <GuardedDialog busy={busy} onClose={onClose}>
    <DialogContent className="max-h-[90vh] overflow-y-auto">
      <DialogHeader><DialogTitle>{t("minor_title")}</DialogTitle></DialogHeader>
      <p className="text-sm text-muted-foreground">{t("minor_help")}</p>
      <div className="space-y-3">
        <FieldSelect id="eam-minor-equipment" label={tr("maintenance:transactions.equipement_2")} value={equipment} onChange={setEquipment}
          placeholder={tr("maintenance:transactions.choisir")} options={setup.equipment.map((e) => ({ value: e.id, label: `${e.code} — ${e.name}` }))} />
        <div className="space-y-1"><Label htmlFor="eam-minor-title">{tr("maintenance:transactions.objet_2")}</Label>
          <Input id="eam-minor-title" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} /></div>
        <div className="space-y-1"><Label htmlFor="eam-minor-done">{t("minor_done")} *</Label>
          <Textarea id="eam-minor-done" value={done} maxLength={1000} onChange={(e) => setDone(e.target.value)} /></div>
        <div className="grid gap-3 sm:grid-cols-2">
          <TextField id="eam-minor-day" label={t("minor_day")} type="date" required value={day} onChange={setDay} />
          <TextField id="eam-minor-hours" label={t("minor_hours")} required value={hours} onChange={setHours} placeholder="0,5" />
        </div>
      </div>
      <DialogError />
      <DialogFooter>
        <GuardedCancel>{tr("maintenance:transactions.annuler")}</GuardedCancel>
        <Button disabled={busy || !ready} onClick={async () => {
          if (await run("record_minor_work", { equipment_id: equipment, title: title.trim(), work_done: done.trim(), work_date: day, hours: amount }, t("minor_saved"))) onClose();
        }}>{t("minor_save")}</Button>
      </DialogFooter>
    </DialogContent>
  </GuardedDialog>;
}
