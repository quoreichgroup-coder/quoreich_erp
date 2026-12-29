import { useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Refreshing, Truncated } from "@/components/downtime/common";
import { LedgerList, text } from "@/components/ledger-grid";
import { LoadError } from "@/components/maintenance/MaintenanceCommon";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useDowntimeReport } from "@/hooks/use-downtime-report";
import { lastSevenDays, oeeText, oeeWhy, type DowntimeOeeIssue } from "@/lib/downtime-report";
import { duration, showSiteTime } from "@/lib/downtime-stops";

const LINK = "text-primary underline-offset-4 hover:underline";

/** Ce qui empêche ou fausse le TRS de la période. Chaque ligne mène à ce qu'il faut corriger. */
export function DowntimeOeeControl({ tenant }: { tenant: string }) {
  const { t } = useTranslation("downtime");
  const [period, setPeriod] = useState(() => lastSevenDays());
  const report = useDowntimeReport(tenant, period);
  const oee = report.data?.oee;
  const what = (issue: DowntimeOeeIssue) => t(`oee.issues.${issue.kind}`, { count: issue.count ?? 0, time: duration(issue.minutes ?? 0) });
  const where = (issue: DowntimeOeeIssue) => issue.order_id ? { to: `/production/transactions?tab=orders&order=${issue.order_id}`, label: issue.order_number ?? "" }
    : issue.kind === "shared" ? { to: "/downtime/master-data?tab=points", label: t("control.toPoints") }
    : issue.kind === "off_shift" ? { to: "/downtime/master-data?tab=shifts", label: t("control.toShifts") } : { to: "/production/transactions?tab=orders", label: t("oee.toOrders") };

  return <>
    <p className="text-sm text-muted-foreground">{t("oee.controlHelp")}</p>
    <div className="grid gap-3 sm:grid-cols-2 lg:max-w-xl">{(["from", "to"] as const).map((key) => <div key={key}><Label htmlFor={`dt-o-${key}`}>{t(`stops.${key}`)}</Label>
      <Input id={`dt-o-${key}`} type="date" required value={period[key]} onChange={(event) => { if (event.target.value) setPeriod({ ...period, [key]: event.target.value }); }} /></div>)}</div>
    <LoadError query={report} />
    {report.isPending && <p role="status">{t("loading")}</p>}
    {report.data && !oee && <p role="note" className="text-sm">{t("rules.oeeProduction")}</p>}
    {oee && <Refreshing stale={report.isPlaceholderData}>
      <p className="text-sm" data-testid="dt-oee-summary"><strong>{t("oee.title")} : {oeeText(oee.totals, "oee", t)}</strong> · {oeeWhy(oee.totals, t)}</p>
      <Truncated shown={oee.issues.length} total={oee.issues_total} />
      <LedgerList<DowntimeOeeIssue> id="downtime-control-oee" label={t("oee.title")} empty={t("oee.noIssue")} rows={oee.issues} rowKey={(issue) => [issue.kind, issue.point_id, issue.line_code, issue.confirmation_id].join(":")} columns={[
        { key: "issue", label: t("oee.columns.issue"), kind: "primary", wide: true, text: what },
        text("point", t("stops.columns.point"), (issue) => `${issue.line_code} · ${issue.point_code}`),
        { key: "when", label: t("oee.columns.when"), text: (issue) => issue.started && issue.ended ? `${showSiteTime(issue.started)} – ${showSiteTime(issue.ended)}` : "—", sort: (issue) => issue.started },
        { key: "fix", label: t("oee.columns.fix"), text: (issue) => where(issue).label, cell: (issue) => <Link className={LINK} to={where(issue).to}>{where(issue).label}</Link> }]} /></Refreshing>}
  </>;
}
