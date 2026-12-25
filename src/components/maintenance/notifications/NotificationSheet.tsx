import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Attachments } from "@/components/Attachments";
import { DocumentPrintButtons } from "@/components/DocumentDetail";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { FieldSelect, formatMoment, LoadError } from "@/components/maintenance/MaintenanceCommon";
import { PRIORITIES } from "@/components/maintenance/common/lists";
import { MaintenanceStatus } from "@/components/maintenance/common/status";
import { DialogError, GuardedCancel, GuardedDialog } from "@/components/maintenance/common/unsaved";
import { useMaintenanceRead } from "@/hooks/use-maintenance";
import { tr } from "@/i18n";
import {
  eventLabel, NOTIFICATION_STATUS_LABEL, personName, PRIORITY_LABEL, toLocalInput,
  type MaintenanceNotification, type MaintenanceNotificationDetail, type MaintenanceNotificationType, type MaintenancePriority, type MaintenanceSetup,
} from "@/lib/maintenance";
import { breakdownText, desiredText, notificationDocument } from "@/lib/maintenance-notifications";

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
        <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
          {rows.map(([label, value]) => <div key={label} className="flex flex-wrap justify-between gap-2 border-b border-border pb-1">
            <dt className="text-muted-foreground">{label}</dt><dd className="text-right">{value}</dd></div>)}
        </dl>
        {n.description && <section><h3 className="text-sm font-medium">{t("field_description")}</h3>
          <p className="whitespace-pre-line text-sm text-muted-foreground">{n.description}</p></section>}
        {n.rejection_reason && <p className="text-sm">{t("field_rejection")} : {n.rejection_reason}</p>}
        {n.closing_note && <p className="text-sm">{t("field_closing")} : {n.closing_note}</p>}
        <div role="group" aria-label={t("actions")} className="flex flex-wrap gap-2" data-testid="eam-notification-sheet-actions">{actions(n)}</div>
        <p className="text-xs text-muted-foreground">{t("no_delete")}</p>
        <Attachments docType="eam_notification" docId={n.id} />
        <section data-testid="eam-notification-history"><h3 className="text-sm font-medium">{tr("maintenance:transactions.historique")}</h3>
          <ul className="space-y-0.5 text-sm">{n.events.map((e) => <li key={e.seq}>
            {formatMoment(e.occurred_at)} · {personName(e.actor_name)} · {eventLabel(e.action)}</li>)}</ul></section>
      </div>}
    </CardContent>
  </Card>;
}

/** Correction d'un avis avant son ordre : seules les valeurs changées partent. */
export function EditNotificationDialog({ setup, types, notification, busy, onClose, onSubmit }: {
  setup: MaintenanceSetup; types: MaintenanceNotificationType[]; notification: MaintenanceNotification; busy: boolean;
  onClose: () => void; onSubmit: (data: Record<string, unknown>) => void;
}) {
  const [title, setTitle] = useState(notification.title);
  const [description, setDescription] = useState(notification.description ?? "");
  const [priority, setPriority] = useState<MaintenancePriority>(notification.priority);
  const [observed, setObserved] = useState(toLocalInput(notification.observed_at));
  const [symptom, setSymptom] = useState(notification.symptom_id ?? "");
  const [type, setType] = useState(notification.type_id ?? "");
  const symptoms = setup.references.filter((r) => r.kind === "symptom" && (r.active || r.id === notification.symptom_id))
    .map((r) => ({ value: r.id, label: r.label }));
  // Une panne déclarée reste sur un type de panne : la base le refuse, autant ne pas le proposer.
  const typeOptions = types.filter((x) => (x.active || x.id === notification.type_id) && (!notification.breakdown || x.category === "malfunction"))
    .map((x) => ({ value: x.id, label: x.name }));
  const data = () => ({
    ...(title.trim() !== notification.title ? { title: title.trim() } : {}),
    ...(description.trim() !== (notification.description ?? "") ? { description: description.trim() || null } : {}),
    ...(priority !== notification.priority ? { priority } : {}),
    ...(observed !== toLocalInput(notification.observed_at) ? { observed_at: new Date(observed).toISOString() } : {}),
    ...((symptom || null) !== notification.symptom_id ? { symptom_id: symptom || null } : {}),
    ...(type && type !== notification.type_id ? { type_id: type } : {}),
  });
  const valid = title.trim() !== "" && observed !== "" && Object.keys(data()).length > 0;
  return <GuardedDialog busy={busy} onClose={onClose}>
    <DialogContent>
      <DialogHeader><DialogTitle>{t("edit_title", { number: notification.number })}</DialogTitle></DialogHeader>
      <div className="space-y-3">
        {typeOptions.length > 1 && <FieldSelect id="eam-edit-notice-type" label={t("field_type")} value={type} onChange={setType} options={typeOptions} />}
        <div className="space-y-1"><Label htmlFor="eam-edit-notice-title">{tr("maintenance:transactions.objet")}</Label>
          <Input id="eam-edit-notice-title" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} /></div>
        <div className="space-y-1"><Label htmlFor="eam-edit-notice-description">{t("field_description")}</Label>
          <Textarea id="eam-edit-notice-description" value={description} maxLength={4000} onChange={(e) => setDescription(e.target.value)} /></div>
        <FieldSelect id="eam-edit-notice-priority" label={t("field_priority")} value={priority}
          onChange={(v) => setPriority(v as MaintenancePriority)} options={PRIORITIES} />
        <div className="space-y-1"><Label htmlFor="eam-edit-notice-observed">{t("field_observed")}</Label>
          <Input id="eam-edit-notice-observed" type="datetime-local" value={observed} max={toLocalInput(new Date().toISOString())}
            onChange={(e) => setObserved(e.target.value)} /></div>
        {symptoms.length > 0 && <FieldSelect id="eam-edit-notice-symptom" label={t("field_symptom")} value={symptom} onChange={setSymptom}
          placeholder="—" options={symptoms} />}
      </div>
      <DialogError />
      <DialogFooter>
        <GuardedCancel>{tr("maintenance:transactions.annuler")}</GuardedCancel>
        <Button disabled={busy || !valid} onClick={() => onSubmit(data())}>{tr("maintenance:transactions.enregistrer")}</Button>
      </DialogFooter>
    </DialogContent>
  </GuardedDialog>;
}
