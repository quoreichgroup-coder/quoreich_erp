import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Attachments } from "@/components/Attachments";
import { DocumentPrintButtons } from "@/components/DocumentDetail";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { FieldSelect, formatHours, formatMoment, LoadError } from "@/components/maintenance/MaintenanceCommon";
import { PRIORITIES } from "@/components/maintenance/common/lists";
import { MaintenanceStatus } from "@/components/maintenance/common/status";
import { SidePanel } from "@/components/maintenance/MaintenanceForms";
import { PartTabs, useNoticeOrderTabs } from "@/components/maintenance/orders/LineTabs";
import { useMaintenanceRead } from "@/hooks/use-maintenance";
import { tr } from "@/i18n";
import {
  eventLabel, NOTIFICATION_STATUS_LABEL, personName, PRIORITY_LABEL, toLocalInput,
  type MaintenanceNotification, type MaintenanceNotificationDetail, type MaintenanceNotificationType, type MaintenanceSetup, type NoticeField,
} from "@/lib/maintenance";
import { breakdownText, desiredText, missingText, notificationDocument } from "@/lib/maintenance-notifications";

const t = (key: string, values?: Record<string, unknown>) => tr(`maintenance:notice_types.${key}`, values);

/**
 * Fiche d'un avis : ce qui a été déclaré, où il en est, son historique et ses pièces jointes.
 * Elle s'ouvre en panneau à côté de la liste, comme la fiche d'un ordre : la liste reste à vue sur grand écran,
 * et la fiche la remplace au téléphone et sur tablette.
 * Les actions sont celles de la liste, fournies par elle : la fiche n'a pas de règle à elle.
 */
export function NotificationSheet({ tenantId, id, onClose, actions }: {
  tenantId: string; id: string; onClose: () => void; actions: (n: MaintenanceNotificationDetail) => ReactNode;
}) {
  const query = useMaintenanceRead<{ notification: MaintenanceNotificationDetail }>(tenantId, "read_notification", { id });
  const n = query.data?.notification;
  // L'avis ouvert prend le focus : au téléphone il remplace la liste, au clavier et au lecteur d'écran il est annoncé.
  const lines = useNoticeOrderTabs(tenantId, n?.work_order_id);
  const heading = useRef<HTMLHeadingElement>(null);
  const shown = n?.id;
  useEffect(() => { if (shown) heading.current?.focus(); }, [shown]);
  const rows: [string, ReactNode][] = n ? [
    [t("column_type"), n.type_name ?? "—"],
    [t("field_equipment"), <Link key="e" className="underline underline-offset-4" to={`/maintenance/master-data?tab=equipment&equipment=${n.equipment_id}`}>{n.equipment_code} — {n.equipment_name}</Link>],
    [t("field_location"), n.location_code ? `${n.location_code} — ${n.location_name ?? ""}` : "—"],
    [t("field_priority"), PRIORITY_LABEL[n.priority]],
    [t("field_observed"), formatMoment(n.observed_at)],
    [t("field_reported"), `${personName(n.reported_by_name)}, ${formatMoment(n.reported_at)}`],
    [t("field_desired"), desiredText(n) || "—"],
    [t("field_stoppage"), breakdownText(n) || "—"],
    [t("field_symptom"), n.symptom_label ?? "—"],
    [t("field_cause"), n.cause_label ?? "—"],
    [t("field_damage"), n.damage_label ?? "—"],
    [t("field_part"), n.object_part_label ?? "—"],
    ...(n.detection_label ? [[tr("maintenance:reliability.detection"), n.detection_label] as [string, ReactNode]] : []),
    ...(n.activity_hours ? [[tr("maintenance:quick_work.minor_hours"), formatHours(n.activity_hours)] as [string, ReactNode]] : []),
    [t("field_order"), n.work_order_id
      ? <Link key="o" className="underline underline-offset-4" to={{ search: `?tab=orders&order=${n.work_order_id}` }} onClick={onClose}>{n.work_order_number}</Link>
      : t("no_order")],
  ] : [];
  return <Card data-testid="eam-notification-sheet">
    <CardHeader className="space-y-2">
      <CardTitle ref={heading} tabIndex={-1} className="scroll-mt-4 break-words leading-tight outline-none max-md:text-xl">
        {n ? `${n.number} — ${n.title}` : t("details")}</CardTitle>
      <div className="flex flex-wrap items-center justify-between gap-2">
        {n ? <MaintenanceStatus status={n.status} label={NOTIFICATION_STATUS_LABEL[n.status]} /> : <span />}
        <div className="flex flex-wrap items-center gap-1">
          {n && <DocumentPrintButtons testId="eam-notification-print" build={() => notificationDocument(n)} />}
          <Button variant="ghost" size="sm" className="max-md:min-h-11" onClick={onClose}>{t("sheet_close")}</Button>
        </div>
      </div>
    </CardHeader>
    <CardContent>
      <LoadError query={query} />
      {query.isPending && <p className="text-sm text-muted-foreground">{tr("maintenance:transactions.chargement")}</p>}
      {n && <div className="space-y-4">
        {missingText(n) && <p className="rounded-md border border-warning/40 bg-warning/10 p-2 text-sm" data-testid="eam-notification-missing">
          {t(n.required_mode === "block" && n.priority !== "urgent" ? "missing_block" : "missing_warn", { fields: missingText(n) })}</p>}
        <div role="group" aria-label={t("actions")} className="flex flex-wrap gap-2" data-testid="eam-notification-sheet-actions">{actions(n)}</div>
        <PartTabs label={t("sheet_tabs")} tabs={[
          { key: "notice", label: t("tab_notice"), content: <>
            <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
              {rows.map(([label, value]) => <div key={label} className="flex flex-wrap justify-between gap-2 border-b border-border pb-1">
                <dt className="text-muted-foreground">{label}</dt><dd className="text-right">{value}</dd></div>)}
            </dl>
            {n.description && <section><h3 className="text-sm font-medium">{t("field_description")}</h3>
              <p className="whitespace-pre-line text-sm text-muted-foreground">{n.description}</p></section>}
            {n.rejection_reason && <p className="text-sm">{t("field_rejection")} : {n.rejection_reason}</p>}
            {n.closing_note && <p className="text-sm">{t("field_closing")} : {n.closing_note}</p>}
            <p className="text-xs text-muted-foreground">{t("no_delete")}</p></> },
          ...lines,
          { key: "attachments", label: tr("maintenance:order_sections.attachments"), content: <Attachments docType="eam_notification" docId={n.id} /> },
          { key: "history", label: tr("maintenance:transactions.historique"), count: n.events.length, content:
            <ul className="space-y-0.5 text-sm" data-testid="eam-notification-history">{n.events.map((e) => <li key={e.seq}>
              {formatMoment(e.occurred_at)} · {personName(e.actor_name)} · {eventLabel(e.action)}</li>)}</ul> },
        ]} />
      </div>}
    </CardContent>
  </Card>;
}

/**
 * Correction d'un avis : toute la fiche au même endroit. Une fois l'ordre créé, objet, équipement, type, priorité et dates sont
 * montrés figés ; la description, le symptôme et la défaillance se corrigent encore. Seules les valeurs changées partent.
 */
export function EditNotificationDialog({ tenantId, setup, types, notification, busy, onClose, onSubmit }: {
  tenantId: string; setup: MaintenanceSetup; types: MaintenanceNotificationType[]; notification: MaintenanceNotification; busy: boolean;
  onClose: () => void; onSubmit: (data: Record<string, unknown>) => void;
}) {
  const lines = useNoticeOrderTabs(tenantId, notification.work_order_id);
  const day = (v: string | null | undefined) => (v ?? "").slice(0, 10);
  const initial = {
    type_id: notification.type_id ?? "", equipment_id: notification.equipment_id, title: notification.title,
    description: notification.description ?? "", priority: notification.priority as string, observed_at: toLocalInput(notification.observed_at),
    desired_start: day(notification.desired_start), desired_end: day(notification.desired_end), symptom_id: notification.symptom_id ?? "",
    damage_id: notification.damage_id ?? "", object_part_id: notification.object_part_id ?? "", cause_id: notification.cause_id ?? "", detection_id: notification.detection_id ?? "",
    breakdown_start: toLocalInput(notification.breakdown_start), breakdown_end: toLocalInput(notification.breakdown_end),
  };
  type Field = keyof typeof initial;
  const [form, setForm] = useState(initial);
  const [breakdown, setBreakdown] = useState(notification.breakdown ?? false);
  const set = (key: Field) => (value: string) => setForm((f) => ({ ...f, [key]: value }));
  const frozen = notification.status === "converted" || notification.status === "closed";
  const can = (code: string) => setup.permissions[`maintenance.${code}`] === true;
  const canFailure = can("plan") || can("execute");
  const refs = (kind: string, current: string) => setup.references.filter((r) => r.kind === kind && (r.active || r.id === current))
    .map((r) => ({ value: r.id, label: r.label }));
  // Une panne déclarée reste sur un type de panne : la base le refuse, autant ne pas le proposer.
  const typeOptions = types.filter((x) => x.id === notification.type_id || (x.active && (!breakdown || x.category === "malfunction")))
    .map((x) => ({ value: x.id, label: x.name }));
  const type = types.find((x) => x.id === form.type_id);
  const need = (f: NoticeField) => (type?.required_fields ?? []).includes(f);
  const label = (text: string, f: NoticeField) => (need(f) ? `${text} (${t("expected")})` : text);
  const equipmentOptions = setup.equipment.some((e) => e.id === notification.equipment_id) ? setup.equipment
    : [{ id: notification.equipment_id, code: notification.equipment_code, name: notification.equipment_name }, ...setup.equipment];

  const data = () => {
    const out: Record<string, unknown> = {};
    const moments: Field[] = ["observed_at", "breakdown_start", "breakdown_end"];
    for (const key of Object.keys(initial) as Field[]) {
      const value = form[key].trim();
      if (value === initial[key].trim()) continue;
      if ((key === "breakdown_start" || key === "breakdown_end") && !breakdown) continue;
      out[key] = value === "" ? null : moments.includes(key) ? new Date(value).toISOString() : value;
    }
    if (breakdown !== (notification.breakdown ?? false)) out.breakdown = breakdown;
    return out;
  };
  const datesOk = form.desired_start === "" || form.desired_end === "" || form.desired_end >= form.desired_start;
  const stopChanged = breakdown !== (notification.breakdown ?? false) || form.breakdown_start !== initial.breakdown_start || form.breakdown_end !== initial.breakdown_end;
  const stopOk = !breakdown || !stopChanged || (form.breakdown_start !== "" && (form.breakdown_end === "" || form.breakdown_end >= form.breakdown_start));
  const valid = form.title.trim() !== "" && form.observed_at !== "" && datesOk && stopOk && Object.keys(data()).length > 0;
  const now = toLocalInput(new Date().toISOString());
  const date = (key: Field, text: string, kind: "date" | "datetime-local", locked = frozen, min?: string) => <div className="space-y-1">
    <Label htmlFor={`eam-edit-notice-${key}`}>{text}</Label>
    <Input id={`eam-edit-notice-${key}`} type={kind} value={form[key]} disabled={locked} min={min || undefined}
      max={kind === "datetime-local" ? now : undefined} onChange={(e) => set(key)(e.target.value)} /></div>;
  const symptoms = refs("symptom", form.symptom_id), damages = refs("damage", form.damage_id), parts = refs("object_part", form.object_part_id), causes = refs("cause", form.cause_id), detections = refs("detection", form.detection_id);
  return <SidePanel busy={busy} onClose={onClose} title={t("edit_title", { number: notification.number })}
    footer={<Button disabled={busy || !valid} onClick={() => onSubmit(data())}>{tr("maintenance:transactions.enregistrer")}</Button>}>
    {frozen && <p className="text-sm text-muted-foreground">{t("frozen_hint")}</p>}
    <div className="grid gap-3 sm:grid-cols-2">
      <FieldSelect id="eam-edit-notice-type" label={t("field_type")} value={form.type_id} onChange={set("type_id")} disabled={frozen} options={typeOptions} />
      <FieldSelect id="eam-edit-notice-priority" label={t("field_priority")} value={form.priority} onChange={set("priority")} disabled={frozen} options={PRIORITIES} />
    </div>
    <FieldSelect id="eam-edit-notice-equipment" label={t("field_equipment")} value={form.equipment_id} onChange={set("equipment_id")} disabled={frozen}
      options={equipmentOptions.map((e) => ({ value: e.id, label: `${e.code} — ${e.name}` }))} />
    <div className="space-y-1"><Label htmlFor="eam-edit-notice-title">{tr("maintenance:transactions.objet")}</Label>
      <Input id="eam-edit-notice-title" value={form.title} maxLength={200} disabled={frozen} onChange={(e) => set("title")(e.target.value)} /></div>
    <div className="space-y-1"><Label htmlFor="eam-edit-notice-description">{label(t("field_description"), "description")}</Label>
      <Textarea id="eam-edit-notice-description" value={form.description} maxLength={4000} onChange={(e) => set("description")(e.target.value)} /></div>
    <div className="grid gap-3 sm:grid-cols-3">
      {date("observed_at", t("field_observed"), "datetime-local")}
      {date("desired_start", label(t("export_desired_start"), "desired_dates"), "date")}
      {date("desired_end", label(t("export_desired_end"), "desired_dates"), "date", frozen, form.desired_start)}
    </div>
    {!datesOk && <p role="alert" className="text-sm text-destructive">{t("desired_order")}</p>}
    <PartTabs label={t("sheet_tabs")} tabs={[{ key: "failure", label: t("tab_failure"), content: <>
      <div className="grid gap-3 sm:grid-cols-2">
        {symptoms.length > 0 && <FieldSelect id="eam-edit-notice-symptom" label={label(t("field_symptom"), "symptom")} value={form.symptom_id} onChange={set("symptom_id")} placeholder="—" options={symptoms} />}
        {canFailure && damages.length > 0 && <FieldSelect id="eam-edit-notice-damage" label={label(t("field_damage"), "damage")} value={form.damage_id} onChange={set("damage_id")} placeholder="—" options={damages} />}
        {canFailure && parts.length > 0 && <FieldSelect id="eam-edit-notice-part" label={label(t("field_part"), "object_part")} value={form.object_part_id} onChange={set("object_part_id")} placeholder="—" options={parts} />}
        {canFailure && causes.length > 0 && <FieldSelect id="eam-edit-notice-cause" label={t("field_cause")} value={form.cause_id} onChange={set("cause_id")} placeholder="—" options={causes} />}
        {canFailure && detections.length > 0 && <FieldSelect id="eam-edit-notice-detection" label={tr("maintenance:reliability.detection")} value={form.detection_id} onChange={set("detection_id")} placeholder="—" options={detections} />}
      </div>
      {can("settings") && [symptoms, damages, parts, causes].some((x) => x.length === 0) && <p className="text-xs text-muted-foreground">
        {t("references_hint")} <Link className="underline underline-offset-4" to="/maintenance/settings?tab=base">{t("references_link")}</Link></p>}
      {canFailure && (type?.category === "malfunction" || breakdown) && <>
        <div className="flex items-center gap-2"><Switch id="eam-edit-notice-breakdown" checked={breakdown}
          onCheckedChange={(on) => { setBreakdown(on); if (on && form.breakdown_start === "") set("breakdown_start")(form.observed_at); }} />
          <Label htmlFor="eam-edit-notice-breakdown">{t("field_breakdown")}</Label></div>
        {breakdown && <div className="grid gap-3 sm:grid-cols-2">
          {date("breakdown_start", t("field_breakdown_start"), "datetime-local", false)}
          {date("breakdown_end", t("breakdown_end"), "datetime-local", false, form.breakdown_start)}
        </div>}
      </>}
    </> }, ...lines]} />
  </SidePanel>;
}
