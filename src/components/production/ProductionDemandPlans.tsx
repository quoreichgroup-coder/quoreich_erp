import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { productionBomRequest, productionForecastRequest, productionKeys } from "@/api/production";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDate, formatDateTime, formatDecimalText } from "@/lib/locale-format";
import type { ProductionContext } from "@/lib/production";

type DemandPlan = {
  id: string; forecast_id: string; version: number; forecast_version: number; forecast_filename: string;
  site: string; product: string; date: string; forecast_quantity: string; sales_quantity: string;
  demand_quantity: string; unit: string; forecast_source_count: number; sales_line_count: number;
};
type PlanDetail = DemandPlan & { forecast_sources: { ref: string; quantity: string }[]; sales_lines: { id: string; remaining: string }[] };
type MpsRelease = { id: string; version: number; forecast_id: string; forecast_version: number; forecast_filename: string;
  expected_bucket_count: number; published_bucket_count: number; complete: boolean; created_at: string };
type MpsDetail = MpsRelease & { buckets: { id: string; version: number; site: string; product: string; date: string;
  demand_quantity: string; unit: string; forecast_source_count: number; sales_line_count: number }[] };
type PlanSourceSummary = Pick<DemandPlan, "id" | "forecast_source_count" | "sales_line_count">;

export function ProductionDemandPlans({ tenant }: { tenant: string }) {
  const { t } = useTranslation("production");
  const plans = useInfiniteQuery({
    queryKey: [...productionKeys.scope(tenant), "demand-plans"],
    initialPageParam: null as number | null, retry: false, refetchOnWindowFocus: false,
    queryFn: ({ pageParam }) => productionForecastRequest<{ rows: DemandPlan[] }>(tenant, "list_plans", pageParam ? { after: pageParam } : {}),
    getNextPageParam: page => page.rows.length === 50 ? page.rows[page.rows.length - 1].version : undefined,
  });
  const rows = plans.data?.pages.flatMap(page => page.rows) ?? [];
  const refresh = <Button variant="outline" disabled={plans.isFetching} onClick={() => void plans.refetch()}>{t("refresh")}</Button>;
  if (plans.isPending) return <p role="status">{t("demandPlans.loading")}</p>;
  if (plans.isError) return <div role="alert" className="space-y-2"><p>{plans.error.message}</p>{refresh}</div>;
  return <section aria-label={t("tab.demand-plans")} className="min-w-0 space-y-4">
    <p className="text-sm text-muted-foreground">{t("demandPlans.scope")}</p>
    {refresh}
    <MpsSnapshots tenant={tenant} />
    {rows.length === 0 ? <div className="space-y-2"><p>{t("demandPlans.empty")}</p>
      <Button asChild variant="outline"><Link to="/production/transactions?tab=forecast-preview">{t("demandPlans.startForecast")}</Link></Button>
    </div> : <Table aria-label={t("demandPlans.title")} mobileColumns={[
      { label: t("demandPlans.columns.version"), kind: "primary", wide: true },
      { label: t("demandPlans.columns.date") }, { label: t("demandPlans.columns.site") },
      { label: t("demandPlans.columns.product") }, { label: t("demandPlans.columns.forecast") },
      { label: t("demandPlans.columns.sales") }, { label: t("demandPlans.columns.demand") },
      { label: t("demandPlans.columns.sources"), kind: "actions" },
    ]}>
      <TableCaption>{t("demandPlans.title")}</TableCaption>
      <TableHeader><TableRow>{["version", "date", "site", "product", "forecast", "sales", "demand", "sources"].map(key =>
        <TableHead key={key}>{t(`demandPlans.columns.${key}`)}</TableHead>)}</TableRow></TableHeader>
      <TableBody>{rows.map(row => <TableRow key={row.id}>
        <TableCell>{t("demandPlans.planVersion", { version: row.version })}<br />
          <span className="text-xs text-muted-foreground">{t("demandPlans.forecastVersion", { version: row.forecast_version, file: row.forecast_filename })}</span></TableCell>
        <TableCell>{formatDate(row.date)}</TableCell><TableCell>{row.site}</TableCell><TableCell>{row.product}</TableCell>
        <TableCell className="tabular-nums">{formatDecimalText(row.forecast_quantity)} {row.unit}</TableCell>
        <TableCell className="tabular-nums">{formatDecimalText(row.sales_quantity)} {row.unit}</TableCell>
        <TableCell className="font-medium tabular-nums">{formatDecimalText(row.demand_quantity)} {row.unit}</TableCell>
        <TableCell><PlanSources tenant={tenant} plan={row} /></TableCell>
      </TableRow>)}</TableBody>
    </Table>}
    {plans.hasNextPage && <Button variant="outline" disabled={plans.isFetchingNextPage} onClick={() => void plans.fetchNextPage()}>
      {plans.isFetchingNextPage ? t("demandPlans.loading") : t("forecast.more")}</Button>}
  </section>;
}

function MpsSnapshots({ tenant }: { tenant: string }) {
  const { t } = useTranslation("production");
  const [forecastId, setForecastId] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const context = useQuery({
    queryKey: [...productionKeys.scope(tenant), "context"], retry: false,
    queryFn: () => productionBomRequest<ProductionContext>(tenant, "context"),
  });
  const releases = useInfiniteQuery({
    queryKey: [...productionKeys.scope(tenant), "mps-releases"], initialPageParam: null as number | null,
    retry: false, refetchOnWindowFocus: false,
    queryFn: ({ pageParam }) => productionForecastRequest<{ rows: MpsRelease[] }>(tenant, "list_mps", pageParam ? { after: pageParam } : {}),
    getNextPageParam: page => page.rows.length === 50 ? page.rows[page.rows.length - 1].version : undefined,
  });
  // Le choix couvre toutes les prévisions qui ont des plans de demande, pas seulement les pages affichées.
  const forecasts = useQuery({
    queryKey: [...productionKeys.scope(tenant), "demand-plans", "mps-forecast-options"], retry: false, refetchOnWindowFocus: false,
    queryFn: async () => {
      const all: DemandPlan[] = [];
      for (let after: number | null = null; ;) {
        const page: { rows: DemandPlan[] } = await productionForecastRequest<{ rows: DemandPlan[] }>(tenant, "list_plans", after ? { after } : {});
        all.push(...page.rows);
        if (page.rows.length < 50) return all;
        after = page.rows[page.rows.length - 1].version;
      }
    },
  });
  const options = [...new Map((forecasts.data ?? []).map(plan => [plan.forecast_id, plan])).values()];
  async function publish() {
    if (!forecastId || pending) return;
    setPending(true); setError(""); setMessage("");
    try {
      const release = await productionForecastRequest<MpsRelease & { created: boolean }>(tenant, "publish_mps", { forecast_id: forecastId });
      await releases.refetch();
      const statusKey = release.created
        ? (release.complete ? "demandPlans.mps.complete" : "demandPlans.mps.partial")
        : (release.complete ? "demandPlans.mps.replayComplete" : "demandPlans.mps.replayPartial");
      setMessage(t(statusKey, {
        version: release.version, published: release.published_bucket_count, expected: release.expected_bucket_count,
      }));
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
    finally { setPending(false); }
  }
  const refresh = <Button variant="outline" disabled={releases.isFetching} onClick={() => void releases.refetch()}>{t("refresh")}</Button>;
  return <section className="min-w-0 space-y-3 rounded-md border p-4" aria-label={t("demandPlans.mps.title")}>
    <h2 className="font-semibold">{t("demandPlans.mps.title")}</h2>
    <p className="text-sm text-muted-foreground">{t("demandPlans.mps.hint")}</p>
    <div className="flex flex-wrap items-end gap-2">
      <label className="block min-w-0 flex-1 space-y-1 text-sm"><span>{t("demandPlans.mps.forecast")}</span>
        <select className="block min-h-10 w-full min-w-0 rounded-md border bg-background px-3" value={forecastId} disabled={pending || options.length === 0}
          onChange={event => { setForecastId(event.target.value); setError(""); setMessage(""); }}>
          <option value="">{t("demandPlans.mps.choose")}</option>
          {options.map(plan => <option key={plan.forecast_id} value={plan.forecast_id}>{t("demandPlans.forecastVersion", { version: plan.forecast_version, file: plan.forecast_filename })}</option>)}
        </select>
      </label>
      {forecasts.isError && <div role="alert" className="flex items-center gap-2"><p>{forecasts.error.message}</p>
        <Button size="sm" variant="outline" onClick={() => void forecasts.refetch()}>{t("retry")}</Button></div>}
      {context.isError && <div role="alert" className="flex items-center gap-2"><p>{context.error.message}</p>
        <Button size="sm" variant="outline" onClick={() => void context.refetch()}>{t("retry")}</Button></div>}
      <Button disabled={pending || context.isPending || context.data?.can_manage !== true || !forecastId} onClick={() => void publish()}>{pending ? t("demandPlans.mps.publishing") : t("demandPlans.mps.publish")}</Button>
      {refresh}
    </div>
    {message && <p role="status">{message}</p>}
    {error && <p role="alert">{error}</p>}
    {context.data?.can_manage === false && <p className="text-sm text-muted-foreground">{t("demandPlans.mps.manageRequired")}</p>}
    {releases.isPending && <p role="status">{t("demandPlans.mps.loading")}</p>}
    {releases.isError && <div role="alert" className="space-y-2"><p>{releases.error.message}</p>{refresh}</div>}
    {releases.data && releases.data.pages.every(page => page.rows.length === 0) && <p>{t("demandPlans.mps.empty")}</p>}
    {releases.data?.pages.flatMap(page => page.rows).map(release => <MpsReleaseRow key={release.id} tenant={tenant} release={release} />)}
    {releases.hasNextPage && <Button variant="outline" disabled={releases.isFetchingNextPage} onClick={() => void releases.fetchNextPage()}>{t("forecast.more")}</Button>}
  </section>;
}

function MpsReleaseRow({ tenant, release }: { tenant: string; release: MpsRelease }) {
  const { t } = useTranslation("production");
  const [open, setOpen] = useState(false);
  const detail = useQuery({
    queryKey: [...productionKeys.scope(tenant), "mps-release", release.id], enabled: open, retry: false, refetchOnWindowFocus: false,
    queryFn: () => productionForecastRequest<MpsDetail>(tenant, "read_mps", { id: release.id }),
  });
  return <details className="border-t pt-2" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer">{t("demandPlans.mps.row", { version: release.version, forecast: release.forecast_version, file: release.forecast_filename })}
      <span className="ml-2">{t(release.complete ? "demandPlans.mps.coverageComplete" : "demandPlans.mps.coveragePartial", {
        published: release.published_bucket_count, expected: release.expected_bucket_count,
      })}</span> · <time dateTime={release.created_at}>{formatDateTime(release.created_at)}</time></summary>
    {open && detail.isPending && <p role="status">{t("demandPlans.mps.loading")}</p>}
    {detail.isError && <div role="alert" className="space-y-1"><p>{detail.error.message}</p>
      <Button size="sm" variant="outline" onClick={() => void detail.refetch()}>{t("retry")}</Button></div>}
    {detail.data && <ul className="list-disc space-y-2 pl-6">{detail.data.buckets.map(bucket => <li key={bucket.id}>
      {formatDate(bucket.date)} · {bucket.site} · {bucket.product} · {formatDecimalText(bucket.demand_quantity)} {bucket.unit}
      <div className="mt-1"><PlanSources tenant={tenant} plan={bucket} /></div>
    </li>)}</ul>}
  </details>;
}

function PlanSources({ tenant, plan }: { tenant: string; plan: PlanSourceSummary }) {
  const { t } = useTranslation("production");
  const [open, setOpen] = useState(false);
  const detail = useQuery({
    queryKey: [...productionKeys.scope(tenant), "demand-plan", plan.id], enabled: open, retry: false, refetchOnWindowFocus: false,
    queryFn: () => productionForecastRequest<PlanDetail>(tenant, "read_plan", { id: plan.id }),
  });
  return <details onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{t("demandPlans.trace", { forecasts: plan.forecast_source_count, sales: plan.sales_line_count })}</summary>
    {open && detail.isPending && <p role="status">{t("demandPlans.loadingSources")}</p>}
    {detail.isError && <div role="alert" className="space-y-1"><p>{detail.error.message}</p>
      <Button size="sm" variant="outline" onClick={() => void detail.refetch()}>{t("retry")}</Button></div>}
    {detail.data && <div className="space-y-2">
      <ul aria-label={t("demandPlans.forecastSources")}>{detail.data.forecast_sources.map(source => <li key={source.ref}>
        {source.ref} · {formatDecimalText(source.quantity)} {detail.data.unit}</li>)}</ul>
      <ul aria-label={t("demandPlans.salesSources")}>{detail.data.sales_lines.map(line => <li key={line.id}>
        {line.id} · {t("demandPlans.selectedRemaining", { amount: `${formatDecimalText(line.remaining)} ${detail.data.unit}` })}</li>)}</ul>
    </div>}
  </details>;
}
