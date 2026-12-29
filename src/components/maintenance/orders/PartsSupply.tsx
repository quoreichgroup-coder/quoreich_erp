import { formatDate, formatQuantity } from "@/components/maintenance/MaintenanceCommon";
import { LinesTable, Section } from "@/components/maintenance/common/lines";
import { MaintenanceStatus } from "@/components/maintenance/common/status";
import { Button } from "@/components/ui/button";
import { partStatusLabel, partsReadyOn, shortageReason, type PartAvailability, type PartPurchase } from "@/lib/maintenance-parts";
import { tr } from "@/i18n";

const t = (key: string, vars?: Record<string, unknown>) => tr(`maintenance:supply.${key}`, vars);
const purchaseText = (p: PartPurchase) => [p.number, p.supplier_name,
  p.kind === "po" ? t(`po_status.${p.status}`) : tr(`maintenance:pr_status.${p.status}`, { defaultValue: p.status })].filter(Boolean).join(" · ");

/** Pièces que le dépôt ne couvre pas : ce qui manque, quand ça arrive, qui le livre, et les deux façons d'attendre. */
export function PartsSupply({ availability, plannedStart, today, waiting, onWait, onReschedule }: {
  availability: PartAvailability[]; plannedStart: string | null; today: string; waiting: boolean;
  onWait?: (expected: string | null) => void; onReschedule?: (day: string) => void;
}) {
  const short = availability.filter((a) => Number(a.shortage) > 0);
  if (short.length === 0) return null;
  const ready = partsReadyOn(availability, today);
  const late = ready !== null && plannedStart !== null && ready > plannedStart;
  return <Section title={tr("maintenance:ui.supply")} action={<div className="flex flex-wrap gap-2">
    {late && onReschedule && <Button type="button" size="sm" variant="outline" className="max-md:min-h-11" onClick={() => onReschedule(ready)}>{t("reschedule", { day: formatDate(ready) })}</Button>}
    {!waiting && onWait && <Button type="button" size="sm" variant="outline" className="max-md:min-h-11" onClick={() => onWait(ready)}>{t("wait")}</Button>}</div>}>
    <LinesTable label={tr("maintenance:ui.supply")} testId="eam-order-supply" empty="—"
      columns={[{ label: tr("maintenance:ui.part"), primary: true }, { label: t("short"), numeric: true }, { label: t("expected"), whole: true }, { label: t("purchase"), wide: true }, { label: t("elsewhere"), wide: true }]}
      rows={short.map((a) => ({ key: a.material_id, cells: [
        <>{a.item_code}{a.item_name && <span className="block text-xs font-normal text-muted-foreground">{a.item_name}</span>}</>,
        <>{formatQuantity(a.shortage)}{Number(a.residual) > 0 && Number(a.residual) < Number(a.shortage) && <span className="block text-xs text-muted-foreground">{t("to_request", { n: formatQuantity(a.residual) })}</span>}
          {shortageReason(a) && <span className="block text-xs text-muted-foreground">{shortageReason(a)}</span>}</>,
        a.expected_on ? <>{formatDate(a.expected_on)}{a.overdue && <span className="block text-xs font-medium text-destructive dark:text-foreground">{t("overdue")}</span>}</> : "—",
        a.purchases?.length ? <ul className="space-y-0.5">{a.purchases.map((p) => <li key={`${p.kind}${p.id}`} className="break-words">{purchaseText(p)}</li>)}</ul> : t("none"),
        a.elsewhere?.length ? <ul className="space-y-0.5">{a.elsewhere.map((w) => <li key={w.warehouse_name}>{w.warehouse_name} : {formatQuantity(w.on_hand)}</li>)}</ul> : "—"] }))} />
  </Section>;
}

export function PartStatusBadge({ availability, id }: { availability: PartAvailability[]; id: string }) {
  const status = availability.find((a) => a.material_id === id)?.status;
  return status ? <MaintenanceStatus status={`part_${status}`} label={partStatusLabel(status)} /> : <>—</>;
}
