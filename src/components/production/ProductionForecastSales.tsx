import { useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { productionForecastRequest, productionKeys } from "@/api/production";
import { Button } from "@/components/ui/button";
import { formatDate, formatDecimalText } from "@/lib/locale-format";
import type { ForecastDemand } from "@/lib/production-forecast";

type SalesLine = { id: string; order_number: string; order_date: string; ordered: string; delivered: string; remaining: string };
type Simulation = { sales: string; consumed: string; residual: string; demand: string; rows: SalesLine[] };
type Published = { version: number; created_at: string; demand: string };

export function ProductionForecastSales({ tenant, id, bucket }: { tenant: string; id: string; bucket: ForecastDemand }) {
  const { t } = useTranslation("production");
  const target = { id, site: bucket.site, product: bucket.product, date: bucket.date };
  const [selected, setSelected] = useState<Record<string, string>>({});
  const [result, setResult] = useState<Simulation | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [published, setPublished] = useState<Published | null>(null);
  const selectedTotal = Object.values(selected).reduce((sum, value) => sum + BigInt(value.replace(".", "").padEnd(value.split(".")[0].length + 9, "0")), 0n);
  const candidates = useInfiniteQuery({
    queryKey: [...productionKeys.scope(tenant), "forecasts", "sales", target],
    initialPageParam: null as string | null, retry: false, refetchOnWindowFocus: false,
    queryFn: ({ pageParam }) => productionForecastRequest<{ rows: SalesLine[]; sales_module_active?: boolean }>(tenant, "sales_candidates", { ...target, ...(pageParam ? { after: pageParam } : {}) }),
    getNextPageParam: page => page.rows.length === 50 ? page.rows[49].id : undefined,
  });
  function refresh() {
    setSelected({}); setResult(null); setPublished(null); setError(""); void candidates.refetch();
  }
  async function calculate() {
    setPending(true); setResult(null); setError("");
    try {
      const lines = Object.entries(selected).map(([id, remaining]) => ({ id, remaining }));
      const result = lines.length
        ? await productionForecastRequest<Simulation>(tenant, "simulate_sales", { ...target, lines })
        : await productionForecastRequest<Simulation>(tenant, "simulate_forecast", target);
      setResult(result);
      setPublished(null);
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
    finally { setPending(false); }
  }
  async function publish() {
    if (!result || pending || published) return;
    setPending(true); setError("");
    try {
      const saved = await productionForecastRequest<Published>(tenant, "publish_bucket", {
        ...target, lines: Object.entries(selected).map(([lineId, remaining]) => ({ id: lineId, remaining })),
      });
      setPublished(saved);
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
    finally { setPending(false); }
  }
  const amount = (value: string) => `${formatDecimalText(value)} ${bucket.unit}`;
  const hasSelectedSales = Object.keys(selected).length > 0;
  const salesReady = !candidates.isFetching && !candidates.isError && !!candidates.data;
  const forecastOnlyReady = !!candidates.data || candidates.isError;
  return <section className="min-w-0 space-y-3 rounded border p-4" aria-label={t("forecastSales.title")}>
    <h3 className="font-medium">{bucket.site} · {bucket.product} · {formatDate(bucket.date)} · {amount(bucket.quantity)}</h3>
    <p>{t("forecastSales.hint")}</p>
    <Button variant="outline" disabled={pending || candidates.isFetching} onClick={refresh}>{t("refresh")}</Button>
    {candidates.isPending && <p role="status">{t("forecastSales.loading")}</p>}
    {(candidates.isError || error) && <p role="alert">{error || candidates.error?.message}</p>}
    {/* V389 : sans le module Ventes, la base rend une liste vide marquée ; la prévision seule reste utilisable. */}
    {candidates.data?.pages[0].sales_module_active === false
      ? <p>{t("forecastSales.salesInactive")}</p>
      : candidates.data?.pages[0].rows.length === 0 && <p>{t("forecastSales.empty")}</p>}
    {candidates.data?.pages.map(page => page.rows.map(line => <label key={line.id} className="flex min-w-0 items-start gap-2 break-words">
      <input type="checkbox" checked={selected[line.id] !== undefined} disabled={pending || candidates.isFetching} onChange={event => {
        const next = { ...selected };
        if (event.target.checked) next[line.id] = line.remaining; else delete next[line.id];
        setSelected(next); setResult(null); setPublished(null); setError("");
      }} />
      <span>{line.order_number} · {t("forecastSales.line", { date: formatDate(line.order_date), ordered: amount(line.ordered),
        delivered: amount(line.delivered), remaining: amount(line.remaining) })}</span>
    </label>))}
    {!!selectedTotal && <p role="status">{t("forecastSales.selected", { amount: amount((selectedTotal / 1000000000n).toString() + (selectedTotal % 1000000000n ? "." + (selectedTotal % 1000000000n).toString().padStart(9, "0").replace(/0+$/, "") : "")) })}</p>}
    {candidates.hasNextPage && <Button variant="outline" disabled={pending || candidates.isFetching} onClick={() => void candidates.fetchNextPage()}>{t("forecast.more")}</Button>}
    <Button disabled={pending || (hasSelectedSales ? !salesReady : !forecastOnlyReady)} onClick={() => void calculate()}>{t("forecastSales.calculate")}</Button>
    {result && <div role="status" className="space-y-1">
      <p>{t("forecastSales.sales", { amount: amount(result.sales) })}</p>
      <p>{t("forecastSales.consumed", { amount: amount(result.consumed) })}</p>
      <p>{t("forecastSales.residual", { amount: amount(result.residual) })}</p>
      <p className="font-semibold">{t("forecastSales.demand", { amount: amount(result.demand) })}</p>
      {published ? <p>{t("forecastSales.published", { version: published.version })}</p>
        : <Button disabled={pending} onClick={() => void publish()}>{t("forecastSales.publish")}</Button>}
    </div>}
  </section>;
}
