import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { productionKeys, productionResourceRequest as rpc } from "@/api/production";
import type { ProductionResourceBinding, ProductionResourceContext } from "@/lib/production";
import { useMyAccess } from "@/hooks/use-my-access";
import { canAccessPage } from "@/lib/module-access";
import { formatDateTime, formatDecimalText } from "@/lib/locale-format";

interface History {
  tenant_id: string;
  events: { id: string; action: "bind" | "disable"; created_at: string; actor_name: string | null;
    before_snapshot: ProductionResourceBinding | null; after_snapshot: ProductionResourceBinding }[];
}

export function ProductionResources({ tenant, readOnly = false }: { tenant: string; readOnly?: boolean }) {
  const { t } = useTranslation("production");
  const client = useQueryClient();
  const access = useMyAccess();
  const key = [...productionKeys.scope(tenant), "resources"];
  const query = useQuery({ queryKey: key, queryFn: () => rpc<ProductionResourceContext>(tenant, "context"), retry: false });
  const [workCenterId, setWorkCenter] = useState("");
  const [siteId, setSite] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [historyId, setHistory] = useState<string | null>(null);
  const busy = useRef(false);
  const request = useRef<{ signature: string; id: string } | null>(null);
  const history = useQuery({ queryKey: [...key, "history", historyId], enabled: !!historyId,
    queryFn: () => rpc<History>(tenant, "history", { id: historyId }), retry: false });
  async function perform(action: "bind" | "disable", data: Record<string, unknown>) {
    if (busy.current) return;
    busy.current = true; setPending(true); setError(""); setSuccess("");
    const signature = JSON.stringify({ action, data });
    if (request.current?.signature !== signature) request.current = { signature, id: crypto.randomUUID() };
    try {
      await rpc(tenant, action, { ...data, request_id: request.current.id });
      request.current = null; setSuccess(t(`resources.success.${action}`));
      await client.invalidateQueries({ queryKey: key });
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
    finally { busy.current = false; setPending(false); }
  }
  if (query.isError) return <div role="alert"><p>{query.error.message}</p><Button onClick={() => void query.refetch()}>{t("retry")}</Button></div>;
  if (!query.data) return <p role="status">{t("resources.loading")}</p>;
  const c = readOnly ? { ...query.data, can_manage: false } : query.data;
  const source = c.work_centers.find(w => w.id === workCenterId);
  const existing = c.bindings.find(b => b.work_center_id === workCenterId);
  const refresh = <Button variant="outline" disabled={pending || query.isFetching} onClick={() => void query.refetch()}>{t("refresh")}</Button>;
  return <section className="min-w-0 space-y-4" aria-label={t(readOnly ? "resources.historyTitle" : "resources.title")}>
    <p className="text-sm text-muted-foreground">{t(readOnly ? "resources.historyIntro" : "resources.intro")}</p>
    {!c.maintenance_active && <p role="alert">{t("resources.maintenanceRequired")}</p>}
    {error && <div role="alert"><p>{error}</p><p>{t("resources.reloadHint")}</p></div>}
    {success && <p role="status">{success}</p>}
    {refresh}
    {c.can_manage && <Card><CardHeader><CardTitle>{t("resources.bindTitle")}</CardTitle></CardHeader><CardContent>
      <form className="space-y-4" onSubmit={event => { event.preventDefault(); if (!source) return;
        void perform("bind", { site_id: siteId, work_center_id: source.id, source_version: source.version,
          calendar_version: source.calendar_version, row_version: existing?.row_version ?? 0 });
      }}>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block min-w-0">{t("resources.source")}<select className="block w-full min-w-0 rounded border bg-background p-2" required disabled={pending || !c.maintenance_active} value={workCenterId}
            onChange={event => { const id = event.target.value; setWorkCenter(id); setSite(c.bindings.find(b => b.work_center_id === id)?.site_id ?? ""); }}>
            <option value="">{t("resources.chooseSource")}</option>{c.work_centers.filter(w => w.active).map(w =>
              <option key={w.id} value={w.id}>{w.code} · {w.name} · {t("versionNumber", { number: w.version })}</option>)}</select></label>
          <label className="block min-w-0">{t("site")}<select className="block w-full min-w-0 rounded border bg-background p-2" required disabled={pending || !c.maintenance_active} value={siteId} onChange={event => setSite(event.target.value)}>
            <option value="">{t("resources.chooseSite")}</option>{c.sites.filter(s => s.active).map(s => <option key={s.id} value={s.id}>{s.code} · {s.name}</option>)}</select></label>
        </div>
        {source && <div className="rounded border bg-muted p-3 text-sm space-y-2">
          <p>{t("resources.inherited", { hours: formatDecimalText(source.hours_per_day), headcount: source.headcount })}</p>
          <p>{source.calendar_id ? t("resources.calendarVersion", { name: source.calendar_name, version: source.calendar_version }) : t("resources.noCalendar")}</p>
          {source.calendar_active === false && <p role="alert">{t("resources.inactiveCalendar")}</p>}
          {existing && <p>{t("resources.existing", { site: existing.site_name, version: existing.row_version })}</p>}
          <p>{t("resources.unknownAvailability")}</p>
        </div>}
        <Button disabled={pending || !c.maintenance_active || !source || !siteId || source.calendar_active === false}>{t(existing ? "resources.revalidate" : "resources.bind")}</Button>
      </form>
    </CardContent></Card>}
    {!c.bindings.length && <p>{t("resources.empty")}</p>}
    <ul className="space-y-3">{c.bindings.map(binding => <li key={binding.id} className="rounded border p-4 space-y-2">
      <h3 className="font-semibold">{binding.source_snapshot.code} · {binding.source_snapshot.name}</h3>
      <p>{binding.site_code} · {binding.site_name}</p>
      <p>{t("resources.validatedVersion", { version: binding.source_snapshot.version, binding: binding.row_version })}</p>
      <p>{t(!binding.active ? "resources.disabled" : binding.source_changed ? "resources.changed" : binding.usable ? "resources.validated" : "resources.unavailable")}</p>
      <p className="text-sm text-muted-foreground">{t("resources.unknownAvailability")}</p>
      {binding.source_changed && <p>{t("resources.currentVersion", { name: binding.current_source.name, version: binding.current_source.version })}</p>}
      <div className="flex gap-2 flex-wrap">
        {c.can_manage && <Button variant="outline" disabled={pending || !c.maintenance_active || !binding.current_source.active} onClick={() => { setWorkCenter(binding.work_center_id); setSite(binding.site_id); }}>{t("resources.select")}</Button>}
        {c.can_manage && binding.active && <Button variant="outline" disabled={pending} onClick={() => void perform("disable", { id: binding.id, row_version: binding.row_version })}>{t("resources.disable")}</Button>}
        <Button variant="outline" onClick={() => setHistory(historyId === binding.id ? null : binding.id)}>{t("resources.history")}</Button>
      </div>
      {historyId === binding.id && <section aria-label={t("resources.history")}>
        {history.isPending && <p role="status">{t("resources.loading")}</p>}
        {history.isError && <div role="alert">{history.error.message}<Button variant="outline" onClick={() => void history.refetch()}>{t("retry")}</Button></div>}
        <ol className="space-y-2">{history.data?.events.map(event => <li key={event.id}>
          <p>{t(`resources.event.${event.action}`)} · {event.actor_name ?? t("resources.unknownActor")} · {formatDateTime(event.created_at)}</p>
          <p>{t("resources.eventVersion", { version: event.after_snapshot.row_version, source: event.after_snapshot.source_snapshot.version })}</p>
        </li>)}</ol>
      </section>}
    </li>)}</ul>
    {canAccessPage("/maintenance/master-data", access.data) && <Button asChild variant="outline"><Link to="/maintenance/master-data?tab=work-centers">{t("resources.openMaintenance")}</Link></Button>}
  </section>;
}
