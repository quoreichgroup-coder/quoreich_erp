import { useState } from "react";
import { FieldSelect } from "@/components/maintenance/MaintenanceCommon";
import { FormDialog, TextField } from "@/components/maintenance/MaintenanceForms";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import type { MaintenancePlanningOrder, MaintenanceSetup } from "@/lib/maintenance";
import { tr } from "@/i18n";

/** Dates d'un ordre. Déplacer un début déjà fixé exige un motif de report. */
export function ScheduleDialog({ setup, order, start: proposedStart, end: proposedEnd, busy, onClose, onSubmit }: {
  setup: MaintenanceSetup; order: Pick<MaintenancePlanningOrder, "number" | "planned_start" | "planned_end" | "requires_shutdown">; busy: boolean; onClose: () => void;
  /** Dates proposées par un glissement dans le Gantt ou par la livraison des pièces ; sinon les dates actuelles. */
  start?: string; end?: string | null;
  onSubmit: (data: Record<string, unknown>) => void;
}) {
  const [start, setStart] = useState(proposedStart ?? order.planned_start ?? "");
  const [end, setEnd] = useState((proposedStart ? proposedEnd : order.planned_end) ?? "");
  const [shutdown, setShutdown] = useState(order.requires_shutdown);
  const [reason, setReason] = useState("");
  const [comment, setComment] = useState("");
  const reasons = setup.references.filter((r) => r.kind === "postponement_reason" && r.active);
  const moved = Boolean(order.planned_start) && start !== order.planned_start;
  return <FormDialog title={tr("maintenance:tpl.schedule_order", { number: order.number })} busy={busy} onClose={onClose}
    canSubmit={Boolean(start) && (!end || end >= start) && (!moved || Boolean(reason))}
    onSubmit={() => onSubmit({ planned_start: start, planned_end: end || null, requires_shutdown: shutdown,
      ...(moved ? { reason_id: reason, comment: comment || null } : {}) })}>
    <TextField id="eam-schedule-start" label={tr("maintenance:planning.debut")} type="date" value={start} onChange={setStart} required />
    <TextField id="eam-schedule-end" label={tr("maintenance:planning.fin")} type="date" value={end} onChange={setEnd} />
    <div className="flex items-center gap-2"><Switch id="eam-schedule-shutdown" checked={shutdown} onCheckedChange={setShutdown} />
      <Label htmlFor="eam-schedule-shutdown">{tr("maintenance:planning.exige_l_arret_de_l_equipement")}</Label></div>
    {moved && <>
      <FieldSelect id="eam-schedule-reason" label={tr("maintenance:planning.motif_de_report")} value={reason} onChange={setReason} placeholder="—"
        options={reasons.map((r) => ({ value: r.id, label: r.label }))} />
      {reasons.length === 0 && <p className="text-xs text-muted-foreground">{tr("maintenance:planning.aucun_motif_de_report_ajoutez_en_dans")}</p>}
      <TextField id="eam-schedule-comment" label={tr("maintenance:planning.commentaire")} value={comment} onChange={setComment} />
    </>}
  </FormDialog>;
}
