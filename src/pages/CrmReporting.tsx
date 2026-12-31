import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Breadcrumb } from "@/components/Breadcrumb";
import { useCurrentFiscalYear } from "@/components/FiscalYearLabel";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { PageHeader } from "@/components/PageHeader";
import { PageShell } from "@/components/PageShell";
import { ReportTable, type ReportColumn, type ReportLine } from "@/components/crm/ReportTable";
import { PipelineAmount } from "@/components/crm/PipelineAmount";
import { TeamMemberSelect } from "@/components/crm/TeamMemberSelect";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAddress } from "@/hooks/use-address";
import { useCrmLists, useCrmOpportunities, useMemberName } from "@/hooks/use-crm-data";
import { useTenantCurrency } from "@/hooks/use-tenant-currency";
import { closedResults, forecastByMonth, forecastByOwner, listAddress, matchesScope, monthLabel, type OwnerResult, type ReportRow, type ReportScope } from "@/lib/crm-forecast";
import { isClosedStage } from "@/lib/crm-lists";
import { pipelineTotals } from "@/lib/crm-roles";
import { formatDate, formatNumber, localIsoDate } from "@/lib/locale-format";

const PERIODS = ["fiscal", "month", "rolling", "all", "custom"] as const;
type Period = (typeof PERIODS)[number];
type Line = ReportLine & ReportRow;
type OwnerLine = ReportLine & OwnerResult;
const rate = (value: number | null) => (value === null ? "—" : `${formatNumber(value, { maximumFractionDigits: 0 })} %`);

export default function CrmReporting() {
  const { t } = useTranslation(["crm", "common"]);
  const { data: all = [], isPending, isError } = useCrmOpportunities();
  const { label, stageColumns } = useCrmLists();
  const memberName = useMemberName();
  const base = useTenantCurrency();
  const fiscal = useCurrentFiscalYear();
  const [address, setAddress] = useAddress();
  const tab = ["results", "stages"].find((x) => x === address.get("tab")) ?? "forecast";
  const owner = address.get("owner");
  const period = PERIODS.find((x) => x === address.get("period")) ?? "fiscal";

  const range = useMemo((): ReportScope => {
    const now = localIsoDate(new Date());
    if (period === "all") return {};
    if (period === "custom") return { from: address.get("from"), to: address.get("to") };
    if (period === "month") return { from: `${now.slice(0, 7)}-01`, to: now };
    if (period === "rolling") return { from: `${Number(now.slice(0, 4)) - 1}${now.slice(4)}`.replace("-02-29", "-02-28"), to: now };
    // Sans exercice ouvert, l'année civile.
    return { from: fiscal?.start_date ?? `${now.slice(0, 4)}-01-01`, to: fiscal?.end_date ?? `${now.slice(0, 4)}-12-31` };
  }, [period, fiscal, address]);

  const ownerName = (key: string) => (key === "none" ? t("crm:reporting.no_owner") : all.find((o) => o.owner_id === key)?.owner_name || memberName(key));
  const lines = (rows: ReportRow[], name: (key: string) => string, to: (key: string) => string): Line[] => rows.map((r) => ({ ...r, label: name(r.key), to: to(r.key) }));
  const sum = (rows: typeof all): Line => ({ key: "total", label: t("crm:shared.total"), count: rows.length, sums: pipelineTotals(rows) });

  const open = all.filter((o) => o.status !== "archived" && !isClosedStage(o.stage) && matchesScope(o, { owner }));
  const months = lines(forecastByMonth(all, { owner }), monthLabel, (close) => listAddress("open", { close, owner }));
  const owners = lines(forecastByOwner(all, { owner }), ownerName, (key) => listAddress("open", { owner: key }));
  const late = months.find((r) => r.key === "late")?.count ?? 0;

  const scope = { ...range, owner };
  const results = closedResults(all, scope);
  const reasons = lines(results.reasons, (key) => (key === "none" ? t("crm:reporting.no_reason") : label("lost_reason", key)), (reason) => listAddress("closed", { ...scope, reason }, "lost"));
  const sellers: OwnerLine[] = results.owners.map((r) => ({ ...r, label: ownerName(r.key), to: listAddress("closed", { ...range, owner: r.key }) }));

  const live = all.filter((o) => o.status !== "archived" && matchesScope(o, { owner }));
  const stages = lines(stageColumns(live.map((o) => o.stage)).map((key) => { const rows = live.filter((o) => o.stage === key); return { key, count: rows.length, sums: pipelineTotals(rows) }; }),
    (key) => label("stage", key), (key) => listAddress(isClosedStage(key) ? "closed" : "open", { owner }, key));

  const count: ReportColumn<Line> = { key: "count", label: t("crm:reporting.count"), count: (r) => r.count };
  const value: ReportColumn<Line> = { key: "value", label: t("crm:reporting.total_value"), amount: (r) => ({ sums: r.sums, value: r.sums.total }) };
  const weighted: ReportColumn<Line> = { key: "weighted", label: t("crm:reporting.weighted_value"), amount: (r) => ({ sums: r.sums, value: r.sums.weighted }) };
  const empty = t(isPending ? "crm:shared.loading" : "crm:reporting.empty");
  const pick = (next: Period) => setAddress(next === "custom" ? { period: next, from: range.from ?? null, to: range.to ?? null } : { period: next === "fiscal" ? null : next, from: null, to: null });

  return (
    <PageShell>
      <div className="space-y-3">
        <Breadcrumb items={[{ label: "CRM", href: "/crm" }, { label: t("common:workspace.reports") }]} />
        <PageHeader title={t("crm:reporting.title")} />
        <GuidanceBanner title={t("crm:reporting.title")} description={t("crm:reporting.description")} />
        {isError && <p role="alert" className="text-sm text-destructive">{t("crm:reporting.unavailable")}</p>}

        <Tabs value={tab} onValueChange={(next) => setAddress({ tab: next === "forecast" ? null : next })} className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <TabsList className="h-auto flex-wrap justify-start">
              {(["forecast", "results", "stages"] as const).map((key) => <TabsTrigger key={key} value={key} className="text-xs max-md:min-h-11">{t(`crm:reporting.tab_${key}`)}</TabsTrigger>)}
            </TabsList>
            <TeamMemberSelect label={t("crm:opportunities.filter_owner")} value={owner} onChange={(next) => setAddress({ owner: next })} emptyLabel={t("crm:opportunities.all_owners")} className="h-9 w-full text-xs sm:w-56" />
          </div>

          <TabsContent value="forecast" className="space-y-3">
            {late > 0 && <p role="status" className="rounded border border-warning/40 bg-warning/10 px-3 py-2 text-xs">{t("crm:reporting.late_note", { count: late })}</p>}
            <ReportTable<Line> id="months" title={t("crm:reporting.by_month")} head={t("crm:shared.expected_close")} rows={months} columns={[count, value, weighted]} total={sum(open)} currency={base} empty={empty} />
            <ReportTable<Line> id="owners" title={t("crm:reporting.by_owner")} head={t("crm:detail.owner")} rows={owners} columns={[count, value, weighted]} total={sum(open)} currency={base} empty={empty} />
          </TabsContent>

          <TabsContent value="results" className="space-y-3">
            <Card className="flex flex-wrap items-end gap-2 p-3">
              <Select value={period} onValueChange={(v) => pick(v as Period)}>
                <SelectTrigger aria-label={t("crm:reporting.period")} className="h-9 w-full text-xs sm:w-56"><SelectValue /></SelectTrigger>
                <SelectContent>{PERIODS.map((x) => <SelectItem key={x} value={x}>{t(`crm:reporting.period_${x}`)}</SelectItem>)}</SelectContent>
              </Select>
              {period === "custom" ? (["from", "to"] as const).map((key) => (
                <label key={key} className="grid flex-1 gap-1 text-xs sm:flex-none">{t(`crm:reporting.${key}`)}
                  <Input type="date" value={address.get(key) ?? ""} onChange={(e) => setAddress({ [key]: e.target.value || null })} className="h-9" /></label>
              )) : range.from && <p className="text-xs text-muted-foreground">{t("crm:reporting.range", { from: formatDate(range.from), to: formatDate(range.to) })}</p>}
            </Card>
            <dl className="grid grid-cols-2 gap-2 lg:grid-cols-4" data-testid="crm-results">
              {([
                ["won", <><span>{formatNumber(results.won.count)}</span><PipelineAmount totals={results.won.sums} amount={results.won.sums.total} currency={base} className="text-xs font-normal" /></>],
                ["lost", <><span>{formatNumber(results.lost.count)}</span><PipelineAmount totals={results.lost.sums} amount={results.lost.sums.total} currency={base} className="text-xs font-normal" /></>],
                ["win_rate", rate(results.rate)],
                ["duration", results.days === null ? "—" : t("crm:reporting.days", { count: results.days })],
              ] as const).map(([key, content]) => <Card key={key} className="p-3"><dt className="text-xs text-muted-foreground">{t(`crm:reporting.${key}`)}</dt><dd className="mt-1 text-lg font-semibold">{content}</dd></Card>)}
            </dl>
            {results.undated > 0 && <p role="status" className="text-xs text-muted-foreground">{t("crm:reporting.undated", { count: results.undated })}</p>}
            <ReportTable<Line> id="reasons" title={t("crm:reporting.by_reason")} head={t("crm:reporting.reason")} rows={reasons} columns={[count, value]} total={{ ...results.lost, key: "total", label: t("crm:shared.total") }} currency={base} empty={empty} />
            <ReportTable<OwnerLine> id="sellers" title={t("crm:reporting.results_by_owner")} head={t("crm:detail.owner")} rows={sellers} currency={base} empty={empty}
              columns={[
                { key: "won", label: t("crm:reporting.won"), count: (r) => r.won.count },
                { key: "won_value", label: t("crm:reporting.won_value"), amount: (r) => ({ sums: r.won.sums, value: r.won.sums.total }) },
                { key: "lost", label: t("crm:reporting.lost"), count: (r) => r.lost.count },
                { key: "rate", label: t("crm:reporting.win_rate"), text: (r) => rate(r.rate) },
              ]}
              total={{ key: "total", label: t("crm:shared.total"), won: results.won, lost: results.lost, rate: results.rate }} />
          </TabsContent>

          <TabsContent value="stages">
            <ReportTable<Line> id="stages" title={t("crm:reporting.funnel")} head={t("crm:shared.stage")} rows={stages} columns={[count, value, weighted]} total={sum(live)} currency={base} empty={empty} />
          </TabsContent>
        </Tabs>
      </div>
    </PageShell>
  );
}
