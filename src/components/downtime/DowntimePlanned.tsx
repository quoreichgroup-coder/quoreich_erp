import { useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Refreshing } from "@/components/downtime/common";
import { DowntimeDeclaration } from "@/components/downtime/DowntimeDeclaration";
import { LedgerList, text } from "@/components/ledger-grid";
import { LoadError } from "@/components/maintenance/MaintenanceCommon";
import { StatusBadge } from "@/components/StatusBadge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { plannedPeriod, useDowntimePlans } from "@/hooks/use-downtime-stops";
import type { DowntimeReason } from "@/lib/downtime-master";
import { siteNow, type DowntimePlan, type DowntimePointState } from "@/lib/downtime-stops";
import { formatDate } from "@/lib/locale-format";

const TONE = { TODO: "info", LATE: "error", OTHER: "warning", DONE: "success" } as const;
const LINK = "text-primary underline-offset-4 hover:underline";

/** Arrêts planifiés par la Maintenance : chacun attend qu'une personne le confirme avec l'heure réelle. */
export function DowntimePlanned({ tenant, points, reasons, canDeclare }: { tenant: string; points: DowntimePointState[]; reasons: DowntimeReason[]; canDeclare: boolean }) {
  const { t } = useTranslation("downtime");
  const [period, setPeriod] = useState(() => plannedPeriod());
  const [confirmed, setConfirmed] = useState<DowntimePlan>();
  const plans = useDowntimePlans(tenant, period);
  const today = (plan: DowntimePlan) => siteNow(points.find((point) => point.id === plan.point_id)?.timezone ?? "UTC").slice(0, 10);
  return <section aria-label={t("planned.title")} className="space-y-4">
    <p className="text-sm text-muted-foreground">{t("planned.help")}</p>
    <div className="grid gap-3 sm:grid-cols-2 lg:max-w-xl">{(["from", "to"] as const).map((key) => <div key={key}><Label htmlFor={`dt-p-${key}`}>{t(`stops.${key}`)}</Label>
      <Input id={`dt-p-${key}`} type="date" required value={period[key]} onChange={(event) => { if (event.target.value) setPeriod({ ...period, [key]: event.target.value }); }} /></div>)}</div>
    <LoadError query={plans} />
    {plans.isPending && <p role="status">{t("loading")}</p>}
    {plans.data && !plans.data.available && <p role="status">{t("planned.unavailable")}</p>}
    {plans.data?.available && <Refreshing stale={plans.isPlaceholderData}><LedgerList<DowntimePlan> id="downtime-planned" label={t("planned.title")} empty={t("planned.none")} rows={plans.data.plans} rowKey={(plan) => `${plan.shutdown_id}:${plan.point_id}`} columns={[
      { key: "plan", label: t("planned.columns.plan"), kind: "primary", text: (plan) => `${plan.code} · ${plan.name}` },
      { key: "days", label: t("planned.columns.days"), text: (plan) => `${formatDate(plan.start_date)} – ${formatDate(plan.end_date)}`, sort: (plan) => plan.start_date },
      text("point", t("stops.columns.point"), (plan) => `${plan.line_code} · ${plan.point_code}`),
      text("orders", t("planned.columns.orders"), (plan) => plan.orders.join(", ")),
      { key: "situation", label: t("stops.columns.status"), filter: "values", text: (plan) => t(`planned.situations.${plan.situation}`), cell: (plan) => <StatusBadge status={TONE[plan.situation]} label={t(`planned.situations.${plan.situation}`)} /> },
      { key: "stop", label: t("planned.columns.stop"), text: (plan) => plan.stop_number ?? plan.near_number ?? "", cell: (plan) => <span className="flex flex-wrap items-center gap-2">
        {plan.stop_number ? <Link className={LINK} to={`/downtime/transactions?stop=${plan.stop_id}`}>{plan.stop_number}</Link>
          : plan.near_number && <Link className={LINK} to={`/downtime/transactions?search=${plan.near_number}`}>{plan.near_number}</Link>}
        {canDeclare && plan.situation !== "DONE" && plan.start_date <= today(plan) && <Button size="sm" variant="outline" className="max-md:min-h-11" aria-label={t("planned.confirmOf", { plan: plan.code, point: plan.point_code })} onClick={() => setConfirmed(plan)}>{t("planned.confirm")}</Button>}</span> }]} /></Refreshing>}
    {confirmed && <DowntimeDeclaration tenant={tenant} points={points} reasons={reasons} pointId={confirmed.point_id} plan={confirmed} onClose={() => setConfirmed(undefined)} />}
  </section>;
}
