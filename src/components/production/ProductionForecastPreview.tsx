import { useMemo, useRef, useState } from "react";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { productionBomRequest, productionForecastRequest, productionKeys } from "@/api/production";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDate, formatDecimalText } from "@/lib/locale-format";
import type { ProductionContext } from "@/lib/production";
import { forecastColumns, forecastMaxBytes, previewProductionForecast, type ForecastDemand } from "@/lib/production-forecast";
import { ProductionForecastSales } from "./ProductionForecastSales";

const tableHeadings = ["needDate", "site", "product", "quantity", "forecast.sources"];
type ForecastHeader = { id: string; version: number; filename: string; line_count: number; created_at: string };
type SavedForecast = ForecastHeader & { demands: ForecastDemand[] };

export function ProductionForecastPreview({ tenant }: { tenant: string }) {
  const { t } = useTranslation("production");
  const catalog = useQuery({ queryKey: [...productionKeys.scope(tenant), "context"],
    queryFn: () => productionBomRequest<ProductionContext>(tenant, "context"), retry: false });
  const [csv, setCsv] = useState<string | null>(null);
  const [error, setError] = useState<"size" | "read" | null>(null);
  const [loading, setLoading] = useState(false);
  const [limit, setLimit] = useState(50);
  const [filename, setFilename] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [salesBucket, setSalesBucket] = useState<ForecastDemand | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const submitting = useRef(false);
  const requestId = useRef("");
  const client = useQueryClient();
  const scope = [...productionKeys.scope(tenant), "forecasts"];
  const history = useInfiniteQuery({
    queryKey: [...scope, "list"], initialPageParam: null as number | null, retry: false,
    queryFn: ({ pageParam }) => productionForecastRequest<{ rows: ForecastHeader[] }>(tenant, "list", pageParam ? { before: pageParam } : {}),
    getNextPageParam: page => page.rows.length === 50 ? page.rows[49].version : undefined,
  });
  const saved = useQuery({ queryKey: [...scope, "read", selectedId], enabled: !!selectedId, retry: false,
    queryFn: () => productionForecastRequest<SavedForecast>(tenant, "read", { id: selectedId }) });
  const latest = useRef(0);
  const result = useMemo(() => csv !== null && catalog.data ? previewProductionForecast(csv, catalog.data) : null, [csv, catalog.data]);
  async function load(file?: File) {
    setSalesBucket(null);
    const request = ++latest.current;
    setCsv(null); setError(null); setLimit(50); setLoading(false); setSelectedId(""); setSaveError("");
    requestId.current = crypto.randomUUID(); setFilename(file?.name ?? "");
    if (!file) return;
    if (file.size > forecastMaxBytes) { setError("size"); return; }
    setLoading(true);
    try {
      const text = await file.text();
      if (request === latest.current) setCsv(text);
    } catch {
      if (request === latest.current) setError("read");
    } finally {
      if (request === latest.current) setLoading(false);
    }
  }
  async function save() {
    if (submitting.current || !catalog.data?.can_manage || !result?.demands.length) return;
    submitting.current = true; setSaving(true); setSaveError("");
    try {
      const items = new Map(catalog.data.items.map(item => [item.code, item]));
      const sites = new Map(catalog.data.sites.map(site => [site.code, site.id]));
      const lines = result.demands.flatMap(d => d.sources.map(source => ({
        ...source, site: d.site, site_id: sites.get(d.site), product: d.product,
        item_id: items.get(d.product)?.id, unit_id: items.get(d.product)?.unit_id, date: d.date,
      })));
      const version = await productionForecastRequest<SavedForecast>(tenant, "save", { filename, request_id: requestId.current, lines });
      client.setQueryData([...scope, "read", version.id], version);
      setSelectedId(version.id); setCsv(null); setLimit(50);
      await client.invalidateQueries({ queryKey: [...scope, "list"] });
    } catch (failure) { setSaveError(failure instanceof Error ? failure.message : String(failure)); }
    finally { submitting.current = false; setSaving(false); }
  }
  const demands = selectedId ? saved.data?.demands : result?.demands;
  if (catalog.isError) return <div role="alert"><p>{catalog.error.message}</p><Button onClick={() => void catalog.refetch()}>{t("retry")}</Button></div>;
  if (!catalog.data) return <p role="status">{t("forecast.loading")}</p>;
  return <section aria-label={t("tab.forecast-preview")} className="min-w-0 space-y-4">
    <p>{t("forecast.hint")}</p>
    <Button asChild variant="outline"><a download="production-forecast.csv" href={`data:text/csv;charset=utf-8,${encodeURIComponent(forecastColumns.join(";") + "\r\n")}`}>{t("forecast.template")}</a></Button>
    <label className="block">{t("forecast.file")}<Input type="file" disabled={saving} accept=".csv,text/csv" onChange={e => {
      const file = e.target.files?.[0]; e.target.value = ""; void load(file);
    }} /></label>
    {saveError && <p role="alert">{saveError}</p>}
    {!!result?.demands.length && <div><p>{filename}</p>{catalog.data.can_manage &&
      <Button disabled={saving} onClick={() => void save()}>{t("forecast.save")}</Button>}</div>}
    <section className="space-y-2" aria-label={t("forecast.history")}><h2 className="font-semibold">{t("forecast.history")}</h2>
      {history.isPending && <p role="status">{t("forecast.loadingHistory")}</p>}
      {history.isError && <div role="alert">{history.error.message} <Button variant="outline" onClick={() => void history.refetch()}>{t("retry")}</Button></div>}
      {history.data?.pages[0].rows.length === 0 && <p>{t("forecast.noHistory")}</p>}
      {history.data?.pages.map(page => page.rows.map(v => <Button key={v.id} variant="outline" disabled={saving || loading}
        onClick={() => { setSalesBucket(null); setCsv(null); setError(null); setSaveError(""); setSelectedId(v.id); setLimit(50); }}>
        {t("forecast.version", { version: v.version, file: v.filename })}</Button>))}
      {history.hasNextPage && <Button variant="outline" disabled={history.isFetching} onClick={() => void history.fetchNextPage()}>{t("forecast.more")}</Button>}
    </section>
    {selectedId && saved.isPending && <p role="status">{t("forecast.loadingHistory")}</p>}
    {selectedId && saved.isError && <div role="alert">{saved.error.message} <Button variant="outline" onClick={() => void saved.refetch()}>{t("retry")}</Button></div>}
    {selectedId && saved.data && <h2 className="font-semibold">{t("forecast.version", { version: saved.data.version, file: saved.data.filename })}</h2>}
    {loading && <p role="status">{t("forecast.reading")}</p>}
    {error && <p role="alert">{t(`forecast.errors.${error}`)}</p>}
    {!!result?.issues.length && <div role="alert"><ul>{result.issues.slice(0, limit).map((issue, index) =>
      <li key={index}>{issue.record && t("forecast.record", { number: issue.record })}{t(`forecast.errors.${issue.code}`)}</li>)}</ul></div>}
    {!!demands?.length && <Table aria-label={t("forecast.totals")} mobileColumns={[
      { label: t("needDate"), kind: "primary" }, { label: t("site") }, { label: t("product") },
      { label: t("quantity") }, { label: t("forecast.sources"), kind: "actions" },
    ]}>
      <TableCaption>{t("forecast.totals")}</TableCaption>
      <TableHeader><TableRow>{tableHeadings.map(key => <TableHead key={key}>{t(key)}</TableHead>)}</TableRow></TableHeader>
      <TableBody>{demands.slice(0, limit).map(d => <TableRow key={JSON.stringify([d.date, d.site, d.product])}>
        <TableCell>{formatDate(d.date)}</TableCell><TableCell>{d.site}</TableCell><TableCell>{d.product}</TableCell>
        <TableCell>{formatDecimalText(d.quantity)} {d.unit}</TableCell><TableCell><details><summary>{t("forecast.sources")} ({d.sources.length})</summary>
          <ul>{d.sources.map(s => <li key={s.ref}>{s.ref} · {formatDecimalText(s.quantity)} {d.unit}</li>)}</ul>
        </details>{selectedId && <Button variant="outline" size="sm" onClick={() => setSalesBucket(d)}>{t("forecastSales.title")}</Button>}</TableCell></TableRow>)}</TableBody>
    </Table>}
    {Math.max(result?.issues.length ?? 0, demands?.length ?? 0) > limit && <Button variant="outline" onClick={() => setLimit(limit + 50)}>{t("forecast.more")}</Button>}
    {selectedId && salesBucket && <ProductionForecastSales key={JSON.stringify([selectedId, salesBucket.site, salesBucket.product, salesBucket.date])}
      tenant={tenant} id={selectedId} bucket={salesBucket} />}
  </section>;
}
