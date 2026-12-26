import { useState } from "react";
import { ExportButtons } from "@/components/ExportButtons";
import { ControlTable, numericColumn } from "@/components/maintenance/common/control-table";
import { FieldSelect, formatDate, LoadError } from "@/components/maintenance/MaintenanceCommon";
import type { ReportPeriod } from "@/components/maintenance/MaintenanceIndicators";
import { SidePanel } from "@/components/maintenance/MaintenanceForms";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useMaintenanceRead } from "@/hooks/use-maintenance";
import { formatNumber } from "@/lib/locale-format";
import { STANDARD_WAITING_REASONS, personName, type MaintenanceNotification, type MaintenanceOrder, type MaintenanceSetup, type OrderWait } from "@/lib/maintenance";
import { tr } from "@/i18n";

const t = (key: string, vars?: Record<string, unknown>) => tr(`maintenance:waits.${key}`, vars);

/** Mettre un ordre en attente, ou préciser l'attente en cours. Le statut de l'ordre ne change pas. */
export function WaitPanel({ order, setup, busy, parts, onClose, onSubmit }: {
  order: MaintenanceOrder; setup: MaintenanceSetup; busy: boolean;
  /** Ouvert depuis les pièces : motif « Pièces » et date de livraison proposés, modifiables. */
  parts?: { expected: string | null } | null; onClose: () => void; onSubmit: (data: Record<string, unknown>) => void;
}) {
  const current = order.extra?.waiting ?? null;
  const own = setup.references.filter((r) => r.kind === "waiting_reason");
  // Une société sans motif d'attente part des cinq motifs courants ; la base les crée à la première attente.
  const standard = own.length === 0;
  const options = standard ? STANDARD_WAITING_REASONS.map((code) => ({ value: code, label: t(`standard.${code}`) }))
    : own.filter((r) => r.active || r.id === current?.reason_id).map((r) => ({ value: r.id, label: r.label }));
  const [reason, setReason] = useState(current?.reason_id ?? (!parts ? "" : standard ? "PIECES" : own.find((r) => r.active && r.code === "PIECES")?.id ?? ""));
  const [note, setNote] = useState(current?.note ?? "");
  const [expected, setExpected] = useState(current?.expected_on ?? parts?.expected ?? "");
  const noteRequired = own.find((r) => r.id === reason)?.comment_required === true;
  const late = expected !== "" && expected < setup.today;
  return <SidePanel busy={busy} onClose={onClose} testId="eam-wait-order" title={t(current ? "edit_title" : "title", { number: order.number })}
    footer={<Button disabled={busy || !reason || late || (noteRequired && !note.trim())} onClick={() => onSubmit({
      ...(standard ? { standard_reason: reason } : { reason_id: reason }), ...(note.trim() ? { note: note.trim() } : {}), ...(expected ? { expected_on: expected } : {}) })}>
      {t(current ? "save" : "submit")}</Button>}>
    <p className="text-sm text-muted-foreground">{t("help")}</p>
    <FieldSelect id="eam-wait-reason" label={t("reason")} value={reason} onChange={setReason} placeholder={tr("maintenance:transactions.choisir")} options={options} />
    <div className="space-y-1"><Label htmlFor="eam-wait-expected">{t("expected")}</Label>
      <Input id="eam-wait-expected" type="date" value={expected} min={setup.today} aria-invalid={late} aria-describedby={late ? "eam-wait-late" : undefined} onChange={(e) => setExpected(e.target.value)} />
      {late && <p id="eam-wait-late" className="text-xs text-destructive">{t("expected_past")}</p>}</div>
    <div className="space-y-1"><Label htmlFor="eam-wait-note">{t("note")}{noteRequired ? " *" : ""}</Label>
      <Textarea id="eam-wait-note" rows={2} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} /></div>
  </SidePanel>;
}

/** Bandeau de l'ordre en attente : quoi, depuis quand, jusqu'à quand. */
export function WaitBanner({ wait, today }: { wait: OrderWait; today: string }) {
  const overdue = Boolean(wait.expected_on && wait.expected_on < today);
  return <div role="note" data-testid="eam-order-wait" className="space-y-1 rounded-md border border-warning/40 bg-warning/10 p-3 text-sm">
    <p><span className="font-semibold">{t("waiting_for", { reason: wait.reason_label })}</span>{" "}
      {t("since", { day: formatDate(wait.started_at.slice(0, 10)), name: personName(wait.started_by_name) })}</p>
    {wait.expected_on && <p className={overdue ? "font-medium text-destructive dark:text-foreground" : undefined}>{t(overdue ? "expected_missed" : "expected_on", { day: formatDate(wait.expected_on) })}</p>}
    {wait.note && <p className="whitespace-pre-line break-words">{wait.note}</p>}
  </div>;
}

/** Rouvrir un ordre clôturé techniquement ; l'avis clos avec lui se rouvre si on le demande. */
export function ReopenPanel({ tenantId, order, busy, onClose, onSubmit }: {
  tenantId: string; order: MaintenanceOrder; busy: boolean; onClose: () => void; onSubmit: (data: Record<string, unknown>) => void;
}) {
  const [reason, setReason] = useState("");
  const [notice, setNotice] = useState(false);
  const lookup = useMaintenanceRead<{ notifications: MaintenanceNotification[] }>(tenantId, "read_notifications",
    { search: order.notification_number ?? "" }, Boolean(order.notification_number));
  const closedNotice = lookup.data?.notifications.find((n) => n.number === order.notification_number && n.status === "closed");
  return <SidePanel busy={busy} onClose={onClose} testId="eam-reopen-order" title={t("reopen_title", { number: order.number })}
    footer={<Button disabled={busy || !reason.trim()} onClick={() => onSubmit({ reason: reason.trim(), ...(notice ? { reopen_notification: true } : {}) })}>{t("reopen")}</Button>}>
    <p className="text-sm text-muted-foreground">{t("reopen_help")}</p>
    <div className="space-y-1"><Label htmlFor="eam-reopen-reason">{t("reopen_reason")} *</Label>
      <Textarea id="eam-reopen-reason" rows={3} value={reason} maxLength={1000} onChange={(e) => setReason(e.target.value)} /></div>
    {closedNotice && <label className="flex min-h-9 cursor-pointer items-center gap-2 text-sm max-md:min-h-11">
      <Checkbox checked={notice} onCheckedChange={(on) => setNotice(on === true)} />{t("reopen_notice", { number: closedNotice.number })}</label>}
  </SidePanel>;
}

interface WaitReason { id: string; code: string; label: string; orders: number; waits: number; open: number; days: number; average_days: number }
/** Rapport : ce qui fait attendre le travail, en jours sur la période. */
export function WaitsReport({ tenantId, period, canExport }: { tenantId: string; period: ReportPeriod; canExport: boolean }) {
  const query = useMaintenanceRead<{ reasons: WaitReason[] }>(tenantId, "read_order_waits", { from: period.from, to: period.to });
  const days = (n: number) => t("days", { n: formatNumber(Number(n), { maximumFractionDigits: 1 }) });
  return <div data-testid="eam-waits-report"><LoadError query={query} />
    <ControlTable<WaitReason> id="report-waits" title={t("report_title")} help={t("report_help")} rows={query.data?.reasons ?? []} pending={query.isPending} empty={t("report_empty")}
      columns={[{ key: "reason", label: t("reason"), kind: "primary", text: (r) => r.label },
        { key: "days", label: t("col_days"), text: (r) => days(r.days), sort: (r) => Number(r.days), ...numericColumn },
        { key: "average", label: t("col_average"), text: (r) => days(r.average_days), sort: (r) => Number(r.average_days), ...numericColumn },
        { key: "orders", label: t("col_orders"), text: (r) => String(r.orders), sort: (r) => r.orders, ...numericColumn },
        { key: "open", label: t("col_open"), text: (r) => String(r.open), sort: (r) => r.open, ...numericColumn }]}
      actions={(shown) => <ExportButtons label={tr("maintenance:transactions.exporter")} filename="attentes-par-motif" disabled={!canExport}
        rows={shown.map((r): Record<string, string | number> => ({ motif: r.label, jours: Number(r.days), moyenne: Number(r.average_days), ordres: r.orders, en_cours: r.open }))}
        columns={[{ key: "motif", header: t("reason") }, { key: "jours", header: t("col_days") }, { key: "moyenne", header: t("col_average") }, { key: "ordres", header: t("col_orders") }, { key: "en_cours", header: t("col_open") }]} />} /></div>;
}
