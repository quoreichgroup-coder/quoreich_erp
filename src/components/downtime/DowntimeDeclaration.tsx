import { useState } from "react";
import { useTranslation } from "react-i18next";
import { downtimeStopRequest } from "@/api/downtime";
import { FIELD, useDowntimeAction } from "@/components/downtime/common";
import { FormDialog } from "@/components/maintenance/MaintenanceForms";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { DowntimeReason } from "@/lib/downtime-master";
import { notifyDone } from "@/lib/maintenance-feedback";
import { reasonsFor, siteNow, type DowntimePointState, type DowntimeStop } from "@/lib/downtime-stops";

/** Déclarer un arrêt, dans un panneau à droite de la liste. */
export function DowntimeDeclaration({ tenant, points, reasons, pointId, onClose }: {
  tenant: string; points: DowntimePointState[]; reasons: DowntimeReason[]; pointId: string; onClose: () => void;
}) {
  const { t } = useTranslation("downtime");
  const { busy, run } = useDowntimeAction(tenant);
  const zone = (id: string) => points.find((point) => point.id === id)?.timezone;
  // La clé reste la même tant que le formulaire est ouvert : un renvoi après coupure ne crée pas un second arrêt.
  const [draft, setDraft] = useState(() => ({ request_key: crypto.randomUUID(), point_id: pointId, started: pointId && zone(pointId) ? siteNow(zone(pointId)!) : "", ended: "", reason_id: "", observation: "" }));
  const change = (values: Partial<typeof draft>) => setDraft((current) => ({ ...current, ...values }));
  const save = async () => {
    let created: DowntimeStop | undefined;
    if (await run(async () => { created = (await downtimeStopRequest<{ stop: DowntimeStop }>(tenant, "declare", draft)).stop; })) {
      onClose();
      notifyDone(t("done.declare"), { stop: { number: created?.number } });
    }
  };
  return <FormDialog title={t("stops.declare")} busy={busy} canSubmit={Boolean(draft.point_id && draft.started)} onClose={onClose} onSubmit={() => void save()} submitLabel={t("master.save")}>
    <p className="text-sm text-muted-foreground">{t("stops.declareHelp")}</p>
    <div><Label htmlFor="dt-s-point">{t("stops.columns.point")}</Label>
      <select id="dt-s-point" className={FIELD} required value={draft.point_id} onChange={(event) => {
        const id = event.target.value, site = zone(id);
        change({ point_id: id, reason_id: "", ...(site && !draft.started && { started: siteNow(site) }) });
      }}><option value="">{t("master.choose")}</option>{points.map((point) => <option key={point.id} value={point.id}>{point.code} · {point.name}</option>)}</select></div>
    <div className="grid gap-3 sm:grid-cols-2">
      <div><Label htmlFor="dt-s-start">{t("stops.start")}</Label><Input id="dt-s-start" type="datetime-local" required value={draft.started} onChange={(event) => change({ started: event.target.value })} /></div>
      <div><Label htmlFor="dt-s-end">{t("stops.end")}</Label><Input id="dt-s-end" type="datetime-local" value={draft.ended} onChange={(event) => change({ ended: event.target.value })} /></div>
    </div>
    <div><Label htmlFor="dt-s-reason">{t("stops.reason")}</Label>
      <select id="dt-s-reason" className={FIELD} value={draft.reason_id} onChange={(event) => change({ reason_id: event.target.value })}><option value="">{t("stops.toQualify")}</option>
        {reasonsFor(reasons, draft.point_id).map((reason) => <option key={reason.id} value={reason.id}>{reason.code} · {reason.name}</option>)}</select></div>
    <div><Label htmlFor="dt-s-note">{t("stops.observation")}</Label><Input id="dt-s-note" maxLength={500} value={draft.observation} onChange={(event) => change({ observation: event.target.value })} /></div>
  </FormDialog>;
}
