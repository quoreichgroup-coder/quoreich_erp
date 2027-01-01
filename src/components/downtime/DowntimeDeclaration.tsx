import { useState } from "react";
import { useTranslation } from "react-i18next";
import { downtimeStopRequest } from "@/api/downtime";
import { FIELD, useDowntimeAction } from "@/components/downtime/common";
import { FormDialog } from "@/components/maintenance/MaintenanceForms";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { DowntimeReason, DowntimeRules } from "@/lib/downtime-master";
import { formatDate } from "@/lib/locale-format";
import { notifyDone, notifyRefused } from "@/lib/maintenance-feedback";
import { reasonsFor, siteNow, type DowntimePlan, type DowntimePointState, type DowntimeStop } from "@/lib/downtime-stops";

/** Déclarer un arrêt, dans un panneau à droite de la liste. */
export function DowntimeDeclaration({ tenant, points, reasons, rules, pointId, plan, onClose }: {
  tenant: string; points: DowntimePointState[]; reasons: DowntimeReason[]; rules?: DowntimeRules; pointId: string; plan?: DowntimePlan; onClose: () => void;
}) {
  const { t } = useTranslation("downtime");
  const { busy, run } = useDowntimeAction(tenant);
  const zone = (id: string) => points.find((point) => point.id === id)?.timezone;
  // La clé reste la même tant que le formulaire est ouvert : un renvoi après coupure ne crée pas un second arrêt.
  const [draft, setDraft] = useState(() => {
    const now = pointId && zone(pointId) ? siteNow(zone(pointId)!) : "", scheduled = reasonsFor(reasons, pointId).filter((reason) => reason.time_element === "scheduled");
    // Le plan ne connaît que des jours : passé, l'heure réelle reste à saisir.
    return { request_key: crypto.randomUUID(), point_id: pointId, started: plan && now.slice(0, 10) > plan.end_date ? "" : now, ended: "", reason_id: plan && scheduled.length === 1 ? scheduled[0].id : "", observation: "",
      ...(plan && { shutdown_id: plan.shutdown_id }) };
  });
  const [query, setQuery] = useState("");
  const [notify, setNotify] = useState(false);
  const point = points.find((one) => one.id === draft.point_id), reason = reasons.find((one) => one.id === draft.reason_id);
  // Sans motif, la personne sur place sait déjà si la machine est cassée ; un motif qui n'est pas une panne tranche la question.
  const machine = !plan && point?.equipment_code && (!reason || reason.breakdown) ? point : undefined;
  const rule = machine && reason?.breakdown ? rules?.notice_rules[machine.criticality ?? "none"] : undefined;
  const wanted = query.trim().toLowerCase(), shown = points.filter((one) => !wanted || one.id === draft.point_id || [one.code, one.name, one.line_code, one.equipment_code].some((value) => value?.toLowerCase().includes(wanted)));
  const change = (values: Partial<typeof draft>) => setDraft((current) => ({ ...current, ...values }));
  const save = async () => {
    let created: DowntimeStop | undefined;
    if (await run(async () => { created = (await downtimeStopRequest<{ stop: DowntimeStop }>(tenant, "declare", draft)).stop; })) {
      onClose();
      notifyDone(t("done.declare"), { stop: { number: created?.number } });
      // L'arrêt est enregistré : un avis refusé se reprend depuis sa fiche.
      if (created && machine && notify && !created.notice_number) {
        try { await downtimeStopRequest(tenant, "notify_maintenance", { stop_id: created.id, version: created.version, breakdown: true }); notifyDone(t("done.notify_maintenance")); }
        catch (refusal) { notifyRefused(refusal instanceof Error ? refusal.message : t("actionFailed")); }
      }
    }
  };
  return <FormDialog title={t(plan ? "planned.confirm" : "stops.declare")} busy={busy} canSubmit={Boolean(draft.point_id && draft.started)} onClose={onClose} onSubmit={() => void save()} submitLabel={t("master.save")}>
    {plan && <p className="text-sm">{t("planned.from", { plan: `${plan.code} · ${plan.name}`, from: formatDate(plan.start_date), to: formatDate(plan.end_date) })}</p>}
    <p className="text-sm text-muted-foreground">{t("stops.declareHelp")}</p>
    {points.length > 10 && !plan && <div><Label htmlFor="dt-s-search">{t("stops.searchPoint")}</Label><Input id="dt-s-search" type="search" placeholder={t("stops.searchPointHint")} value={query} onChange={(event) => setQuery(event.target.value)} /></div>}
    <div><Label htmlFor="dt-s-point">{t("stops.columns.point")}</Label>
      <select id="dt-s-point" className={FIELD} required disabled={Boolean(plan)} value={draft.point_id} onChange={(event) => {
        const id = event.target.value, site = zone(id);
        change({ point_id: id, reason_id: "", ...(site && !draft.started && { started: siteNow(site) }) });
      }}><option value="">{t(wanted ? "stops.matches" : "master.choose", { count: shown.length })}</option>{shown.map((point) => <option key={point.id} value={point.id}>{point.code} · {point.name}</option>)}</select></div>
    <div className="grid gap-3 sm:grid-cols-2">
      <div><Label htmlFor="dt-s-start">{t("stops.start")}</Label><Input id="dt-s-start" type="datetime-local" required value={draft.started} onChange={(event) => change({ started: event.target.value })} /></div>
      <div><Label htmlFor="dt-s-end">{t("stops.end")}</Label><Input id="dt-s-end" type="datetime-local" value={draft.ended} onChange={(event) => change({ ended: event.target.value })} /></div>
    </div>
    <div><Label htmlFor="dt-s-reason">{t("stops.reason")}</Label>
      <select id="dt-s-reason" className={FIELD} value={draft.reason_id} onChange={(event) => change({ reason_id: event.target.value })}><option value="">{t("stops.toQualify")}</option>
        {reasonsFor(reasons, draft.point_id).map((reason) => <option key={reason.id} value={reason.id}>{reason.code} · {reason.name}</option>)}</select></div>
    <div><Label htmlFor="dt-s-note">{t("stops.observation")}</Label><Input id="dt-s-note" maxLength={500} value={draft.observation} onChange={(event) => change({ observation: event.target.value })} /></div>
    {machine && <div className="space-y-1 rounded-md border p-3 text-sm">
      <p>{t("notice.machine", { code: machine.equipment_code, class: t(`notice.classes.${machine.criticality ?? "none"}`) })}</p>
      <label className="flex min-h-10 items-center gap-2"><input type="checkbox" checked={notify} onChange={(event) => setNotify(event.target.checked)} />{t("notice.now")}</label>
      <p className="text-muted-foreground">{t(rule === "auto" ? "notice.auto" : "notice.noOrder", { count: rules?.notice_delay_minutes ?? 0 })}</p></div>}
  </FormDialog>;
}
