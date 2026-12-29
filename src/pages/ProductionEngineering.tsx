import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTenantId } from "@/hooks/use-tenant";
import { PageShell } from "@/components/PageShell";
import { PageHeader } from "@/components/PageHeader";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { LedgerList, text } from "@/components/ledger-grid";
import { confirmLeavePage } from "@/components/maintenance/common/unsaved";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Breadcrumb } from "@/components/Breadcrumb";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import { useMyAccess } from "@/hooks/use-my-access";
import { ModulePostingSettings } from "@/components/AccountSets";
import { GlTransferPanel } from "@/components/GlTransferPanel";
import { canAccessPage } from "@/lib/module-access";

import { useAuth } from "@/contexts/AuthContext";
import { usePersistentState } from "@/hooks/use-persistent-state";
import { ProductionBomEditor as Editor } from "@/components/production/ProductionBomEditor";
import { ProductionBomStructure as Structure } from "@/components/production/ProductionBomStructure";
import { ProductionBomReview } from "@/components/production/ProductionBomReview";
import { ProductionDashboard } from "@/components/production/ProductionDashboard";
import { ProductionResources } from "@/components/production/ProductionResources";
import { ProductionRoutings } from "@/components/production/ProductionRoutings";
import { ProductionVersions } from "@/components/production/ProductionVersions";
import { ProductionForecastPreview } from "@/components/production/ProductionForecastPreview";
import { ProductionDemandPlans } from "@/components/production/ProductionDemandPlans";
import { ProductionOrders, ProductionWipTab } from "@/components/production/ProductionOrders";
import { ProductionConversion } from "@/components/production/ProductionConversion";
import { ProductionGenealogy } from "@/components/production/ProductionGenealogy";
import { ProductionSettingsCard } from "@/components/production/ProductionSettingsCard";
import { productionBomRequest as rpc, productionKeys, productionErrorCode } from "@/api/production";
import type { ProductionBom as Bom, ProductionBomSummary, ProductionContext as Context, ProductionSite } from "@/lib/production";

export type ProductionView = "dashboard" | "transactions" | "master-data" | "reporting" | "control" | "settings";
const VIEW_TABS: Record<ProductionView, string[]> = {
  dashboard: [], transactions: ["orders", "forecast-preview", "demand-plans", "conversion", "reviews", "routing-reviews", "version-reviews", "wip"], "master-data": ["boms", "sites", "resources", "routings", "versions"], reporting: ["requirements", "routing-times", "version-requirements", "genealogy"],
  control: ["history", "routing-history", "resource-history", "version-history"], settings: ["rules", "posting", "access"],
};
/** Transactions : quatre groupes, puis les onglets du groupe. Les valeurs de `?tab=` ne changent pas. */
const TRANSACTION_GROUPS = { orders: ["orders"], planning: ["forecast-preview", "demand-plans", "conversion"], reviews: ["reviews", "routing-reviews", "version-reviews"], posting: ["wip"] };
/** Onglets déplacés des Rapports vers les Transactions (V556) : les anciens liens restent valables. */
const MOVED = ["forecast-preview", "demand-plans"];

export default function ProductionEngineering({ view = "master-data" }: { view?: ProductionView }) {
  const { t } = useTranslation("production");
  useTranslation("maintenance"); // avertissement commun de saisie non enregistrée
  const tenant = useTenantId();
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const tabs = VIEW_TABS[view];
  const tab = tabs.includes(params.get("tab") ?? "") ? params.get("tab")! : tabs[0] ?? "";
  const workspaceKey = `${tenant.data}:${user?.id ?? ""}:${view}:${tab}`;
  const content = tenant.isError ? <div role="alert"><p>{tenant.error?.message}</p><Button onClick={() => void tenant.refetch()}>{t("retry")}</Button></div>
    : tenant.data ? view === "dashboard" ? <ProductionDashboard key={workspaceKey} tenant={tenant.data} />
      : view === "master-data" && tab === "resources"
      ? <ProductionResources key={workspaceKey} tenant={tenant.data} />
      : view === "master-data" && tab === "routings" ? <ProductionRoutings key={workspaceKey} tenant={tenant.data} />
      : view === "master-data" && tab === "versions" ? <ProductionVersions key={workspaceKey} tenant={tenant.data} />
      : view === "transactions" && tab === "orders" ? <ProductionOrders key={workspaceKey} tenant={tenant.data} />
      : view === "transactions" && tab === "wip" ? <ProductionWipTab key={workspaceKey} tenant={tenant.data} />
      : view === "transactions" && tab === "conversion" ? <ProductionConversion key={workspaceKey} tenant={tenant.data} />
      : view === "transactions" && tab === "version-reviews" ? <ProductionVersions key={workspaceKey} tenant={tenant.data} mode="review" />
      : view === "reporting" && tab === "version-requirements" ? <ProductionVersions key={workspaceKey} tenant={tenant.data} mode="report" />
      : view === "transactions" && tab === "forecast-preview" ? <ProductionForecastPreview key={workspaceKey} tenant={tenant.data} />
      : view === "transactions" && tab === "demand-plans" ? <ProductionDemandPlans key={workspaceKey} tenant={tenant.data} />
      : view === "reporting" && tab === "genealogy" ? <ProductionGenealogy key={workspaceKey} tenant={tenant.data} />
      : view === "control" && tab === "version-history" ? <ProductionVersions key={workspaceKey} tenant={tenant.data} mode="history" />
      : view === "transactions" && tab === "routing-reviews" ? <ProductionRoutings key={workspaceKey} tenant={tenant.data} mode="review" />
      : view === "reporting" && tab === "routing-times" ? <ProductionRoutings key={workspaceKey} tenant={tenant.data} mode="report" />
      : view === "control" && tab === "routing-history" ? <ProductionRoutings key={workspaceKey} tenant={tenant.data} mode="history" />
      : view === "control" && tab === "resource-history" ? <ProductionResources key={workspaceKey} tenant={tenant.data} readOnly />
      : <Workspace key={workspaceKey} tenant={tenant.data} view={view} tab={tab} /> : <p role="status">{t("loadingTenant")}</p>;
  if (view === "reporting" && MOVED.includes(params.get("tab") ?? "")) return <Navigate replace to={`/production/transactions?${params}`} />;
  const open = async (value: string) => {
    if (!await confirmLeavePage()) return;
    const next = new URLSearchParams(params); next.set("tab", value);
    // Les filtres d'une liste ne suivent pas dans un autre onglet.
    for (const key of ["order", "status", "search", "late", "missing", "state"]) next.delete(key);
    setParams(next, { replace: true });
  };
  const groups = Object.entries(TRANSACTION_GROUPS);
  const group = groups.find(([, values]) => values.includes(tab));
  const list = (values: readonly { value: string; label: string }[], label: string) => <TabsList className="grid h-auto w-full grid-cols-2 overflow-visible sm:flex sm:w-fit sm:flex-wrap" aria-label={label}>
    {values.map(({ value, label: name }) => <TabsTrigger className="h-auto min-w-0 whitespace-normal break-words px-2 py-2 text-center max-md:min-h-11" key={value} value={value}>{name}</TabsTrigger>)}</TabsList>;
  const tabLabels = (values: string[]) => values.map(value => ({ value, label: t(`tab.${value}`) }));
  return <PageShell>
    <Breadcrumb items={view === "dashboard" ? [{ label: t("moduleTitle") }] : [{ label: t("moduleTitle"), href: "/production" }, { label: t(`view.${view}.title`) }]} />
    <GuidanceBanner message={t(`view.${view}.description`)} />
    <PageHeader title={t(`view.${view}.title`)} actions={<Badge variant="outline">{t("inDevelopment")}</Badge>} />
    {view === "transactions" && group ? <Tabs value={group[0]} onValueChange={value => open(TRANSACTION_GROUPS[value as keyof typeof TRANSACTION_GROUPS][0])}>
      {list(groups.map(([value]) => ({ value, label: t(`group.${value}`) })), t(`view.${view}.title`))}
      <TabsContent className="min-w-0 break-words" value={group[0]}>{group[1].length === 1 ? content : <Tabs value={tab} onValueChange={open}>
        {list(tabLabels(group[1]), t(`group.${group[0]}`))}
        <TabsContent className="min-w-0 break-words" value={tab}>{content}</TabsContent>
      </Tabs>}</TabsContent>
    </Tabs> : tabs.length ? <Tabs value={tab} onValueChange={open}>{list(tabLabels(tabs), t(`view.${view}.title`))}
      <TabsContent className="min-w-0 break-words" value={tab}>{content}</TabsContent>
    </Tabs> : content}
  </PageShell>;
}
function Workspace({ tenant, view, tab }: { tenant: string; view: ProductionView; tab: string }) {
  const { t } = useTranslation("production");
  const client = useQueryClient();
  const { user } = useAuth();
  const access = useMyAccess();
  const key = productionKeys.scope(tenant);
  const context = useQuery({ queryKey: [...key, "context"], queryFn: () => rpc<Context>(tenant, "context"), retry: false });
  const listing = useQuery({ queryKey: [...key, "list"], retry: false, queryFn: async () => {
    const rows: ProductionBomSummary[] = [];
    const seen = new Set<string>();
    let after: { code: string; revision: number; id: string } | undefined;
    for (;;) {
      const page = await rpc<{ tenant_id: string; rows: ProductionBomSummary[] }>(tenant, "list", after ? { after } : {});
      for (const row of page.rows) {
        if (seen.has(row.id)) throw new Error(t("paginationError"));
        seen.add(row.id); rows.push(row);
      }
      if (page.rows.length < 100) return rows;
      const last = page.rows[page.rows.length - 1];
      after = { code: last.code, revision: last.revision, id: last.id };
    }
  } });
  const [selected, select] = useState<Bom | "new" | null>(null);
  const [error, setError] = useState("");
  const [failureCode, setFailureCode] = useState<string>();
  const [success, setSuccess] = useState("");
  const [dirty, setDirty] = useState(false);
  const [structurePending, setStructurePending] = useState(false);
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const request = useRef<{ signature: string; id: string } | null>(null);
  const [siteName, setSiteName] = useState("");
  const preferenceKey = `production:${tenant}:${user?.id ?? ""}:${view}`;
  const [storedSite, setFilterSite] = usePersistentState<unknown>(`${preferenceKey}:site`, "");
  const [storedItem, setFilterItem] = usePersistentState<unknown>(`${preferenceKey}:item`, "");
  const [storedState, setFilterState] = usePersistentState<unknown>(`${preferenceKey}:state`, view === "transactions" ? "submitted" : "");
  const filterSite = typeof storedSite === "string" ? storedSite : "";
  const filterItem = typeof storedItem === "string" ? storedItem : "";
  const filterState = typeof storedState === "string" && ["draft","submitted","approved","rejected"].includes(storedState) ? storedState : "";
  // Le tableau de bord demande les fiches soumises : son lien prime sur les derniers filtres choisis.
  const asked = useSearchParams()[0].get("state");
  useEffect(() => { if (asked) { setFilterState(asked); setFilterSite(""); setFilterItem(""); } }, [asked, setFilterState, setFilterSite, setFilterItem]);
  const [review, setReview] = useState<Bom | null>(null);
  const [timezone, setTimezone] = useState<string | null>(null);
  const reviewTrigger = useRef<HTMLButtonElement | null>(null);
  async function perform<T = Bom>(action: string, data: Record<string, unknown>, done?: (result: T) => void) {
    if (busy.current) return;
    busy.current = true; setPending(true); setError(""); setFailureCode(undefined); setSuccess("");
    const signature = JSON.stringify({ action, data });
    if (request.current?.signature !== signature) request.current = { signature, id: crypto.randomUUID() };
    try {
      const result = await rpc<T>(tenant, action, { ...data, request_id: request.current.id });
      request.current = null;
      done?.(result);
      setSuccess(t(`success.${action}`, { code: (result as { code?: string }).code }));
      await client.invalidateQueries({ queryKey: key });
      if (["create", "save", "revise"].includes(action)) {
        try { done?.(await rpc<T>(tenant, "read", { id: (result as { id: string }).id })); }
        catch (failure) { setError(t("savedReadFailed", { message: failure instanceof Error ? failure.message : String(failure) })); }
      }
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); setFailureCode(productionErrorCode(e)); }
    finally { busy.current = false; setPending(false); }
  }
  async function open(id: string) {
    if (busy.current) return;
    busy.current = true; setPending(true); setError("");
    try { select(await rpc<Bom>(tenant, "read", { id })); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { busy.current = false; setPending(false); }
  }
  async function loadReview(id: string, trigger?: HTMLButtonElement | null) {
    if (busy.current) return;
    if (trigger) reviewTrigger.current = trigger;
    busy.current = true; setPending(true); setError(""); setFailureCode(undefined);
    try { setReview(await rpc<Bom>(tenant, "read", { id })); }
    catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
    finally { busy.current = false; setPending(false); }
  }
  if (context.isError || listing.isError) return <div role="alert"><p>{(context.error || listing.error)?.message}</p>
    <Button variant="outline" onClick={() => { void context.refetch(); void listing.refetch(); }}>{t("retry")}</Button></div>;
  if (!context.data || !listing.data) return <p role="status">{t("loadingBoms")}</p>;
  const c = context.data;
  const siteFilter = c.sites.some(site => site.id === filterSite) ? filterSite : "";
  const itemFilter = c.items.some(item => item.id === filterItem) ? filterItem : "";
  const feedback = <>
    {success && <p role="status" className="rounded border bg-muted p-3 text-sm">{success}</p>}
    {pending && <p role="status" className="text-sm text-muted-foreground">{t("saving")}</p>}
    {error && !review && <div role="alert" className="space-y-2 text-destructive"><p>{error}</p>
      {selected && selected !== "new" && <Button variant="outline" disabled={pending} onClick={() => void open(selected.id)}>{t("reloadBom")}</Button>}
      {failureCode === "40001" && <p>{t("staleHint")}</p>}
    </div>}
  </>;
  const sitesPanel = (
    <section className="min-w-0 space-y-3 rounded-md border p-4"><h2 className="font-semibold">{t("sites")}</h2>
      <ul>{c.sites.map(s => <li key={s.id}>{s.code} · {s.name}</li>)}</ul>
      {c.can_manage_sites && <form className="flex min-w-0 flex-wrap items-end gap-3" onSubmit={e => { e.preventDefault(); void perform<ProductionSite>("site_create", { name: siteName.trim(), timezone: timezone ?? c.default_timezone ?? "UTC" }, () => setSiteName("")); }}>
        <label className="block min-w-0 flex-1 space-y-1">{t("siteName")}<Input required maxLength={160} value={siteName} disabled={pending} onChange={e => setSiteName(e.target.value)} /></label>
        <label className="block min-w-0 flex-1 space-y-1">{t("timezone")}<Input required value={timezone ?? c.default_timezone ?? "UTC"} disabled={pending} onChange={e => setTimezone(e.target.value)} /></label>
        <Button disabled={pending || !siteName.trim()}>{t("createSite")}</Button>
      </form>}
    </section>
  );
  if (view === "master-data" && tab === "sites") return <div className="space-y-4">{feedback}{sitesPanel}</div>;
  if (view === "settings" && tab === "posting") return canAccessPage("/journal", access.data)
    ? <div className="flex min-w-0 flex-col gap-4"><ModulePostingSettings modules={["PRD"]} /><GlTransferPanel module="PRODUCTION" /></div>
    : <p className="text-sm text-muted-foreground">{t("pilot.postingRight")}</p>;
  if (view === "settings") return <div className="space-y-4">{feedback}{tab === "rules" ? <><ProductionSettingsCard tenant={tenant} /><Card>
    <CardHeader><CardTitle>{t("rulesTitle")}</CardTitle></CardHeader><CardContent className="space-y-3 text-sm">
      <p>{t("inheritedHint")}</p><p>{t("quantityHint")}</p><p>{t("independentReviewHint")}</p><p>{t("replacementPolicy")}</p>
      <p>{t("validityHint")}</p>
    </CardContent></Card><Card><CardHeader><CardTitle>{t("routingRulesTitle")}</CardTitle></CardHeader><CardContent className="space-y-3 text-sm">
      <p>{t("resources.intro")}</p><p>{t("routings.intro")}</p><p>{t("routings.timeRule")}</p><p>{t("resources.unknownAvailability")}</p>
      <div className="flex flex-wrap gap-2"><Button asChild variant="outline"><Link to="/production/master-data?tab=resources">{t("resources.title")}</Link></Button>
        <Button asChild variant="outline"><Link to="/production/master-data?tab=routings">{t("routings.title")}</Link></Button></div>
    </CardContent></Card></> : <Card><CardHeader><CardTitle>{t("accessTitle")}</CardTitle></CardHeader><CardContent className="min-w-0 space-y-4">
      <dl className="grid gap-3 sm:grid-cols-2">{([
        ["read", true], ["prepare", c.can_manage], ["approve", c.can_approve],
        ...(["order", "execute", "close", "export"] as const).map(code => [code, access.data?.permissions.includes(`production.${code}`) ?? false] as const), ["sites", c.can_manage_sites],
        ["resources", access.data?.permissions.includes("production.resources_manage") ?? false],
        ["publish", access.data?.permissions.includes("production.plan_publish") ?? false],
        ["settings", access.data?.permissions.includes("production.settings") ?? false],
      ] as const).map(([permission, allowed]) => <div className="min-w-0" key={permission}><dt className="text-sm text-muted-foreground">{t(`permission.${permission}`)}</dt><dd>{t(allowed ? "allowed" : "notAllowed")}</dd></div>)}</dl>
      <p className="text-sm text-muted-foreground">{t("accessGuidance")}</p>
      {canAccessPage("/settings?tab=roles", access.data) && <Button asChild variant="outline"><Link to="/settings?tab=roles">{t("manageRoles")}</Link></Button>}
      {canAccessPage("/admin/modules", access.data) && <Button asChild variant="outline"><Link to="/admin/modules">{t("manageModules")}</Link></Button>}
    </CardContent></Card>}</div>;
  const master = view === "master-data";
  const canReview = master || view === "transactions";
  const readOnlyContext = master ? c : { ...c, can_manage: false };
  const itemOf = (b: ProductionBomSummary) => c.items.find(i => i.id === b.item_id)?.name || b.item_id;
  const visibleBoms = listing.data.filter(b => (!siteFilter || b.site_id === siteFilter)
    && (!itemFilter || b.item_id === itemFilter) && (!filterState || b.state === filterState)).reverse();
  return <div className="min-w-0 space-y-6 break-words">
    {(master || view === "transactions") && <p className="text-sm text-muted-foreground">{t("preparationHint")}</p>}
    {feedback}
    {selected && selected !== "new" && view === "reporting" && <div className="flex flex-wrap items-center gap-3"><h2 className="font-semibold">{selected.code} · {t("revision", { number: selected.revision })}</h2><Button variant="outline" onClick={() => select(null)}>{t("backToList")}</Button></div>}
    {selected && selected !== "new" && (master || view === "reporting") && <Structure key={"structure:" + selected.id + ":" + selected.row_version} tenant={tenant} bom={selected} context={readOnlyContext} hasUnsavedChanges={dirty} onBusyChange={setStructurePending}
      onRefresh={() => void open(selected.id)} onChange={async result => {
        select(result); await client.invalidateQueries({ queryKey: key });
        select(await rpc<Bom>(tenant, "read", { id: result.id }));
      }} />}
    {review && <ProductionBomReview key={`${review.id}:${review.row_version}`} bom={review} context={c} userId={user?.id}
      pending={pending} error={error} returnFocusRef={reviewTrigger} onClose={() => { setReview(null); setError(""); }}
      onRefresh={() => void loadReview(review.id)} onAction={(action, data) => void perform(action, data, () => setReview(null))} />}
    {selected ? view === "reporting" ? null : <Editor key={typeof selected === "string" ? "new" : "editor:" + selected.id + ":" + selected.row_version} bom={selected === "new" ? null : selected}
      context={readOnlyContext} pending={pending || structurePending} onDirtyChange={setDirty} onClose={() => { select(null); setError(""); }}
      onSave={(data) => void perform(selected === "new" ? "create" : "save", data, (result) => select(result))} />
      : <section className="space-y-3">{master && <Button disabled={!c.can_manage || pending || !c.sites.some(s => s.active) || !c.items.some(i => i.status === "active" && i.item_type === "stock" && i.unit_active !== false && ["manufactured","mixed"].includes(i.procurement_mode))} onClick={() => { select("new"); setError(""); setSuccess(""); }}>{t("newBom")}</Button>}
        <Button variant="outline" disabled={pending || context.isFetching || listing.isFetching}
          onClick={() => { void context.refetch(); void listing.refetch(); }}>{t("refresh")}</Button>
        {master && c.can_manage && !c.sites.some(site => site.active) && <p role="note" className="text-sm text-muted-foreground">{t("noActiveSite")}</p>}
        {master && c.can_manage && !c.items.some(item => item.status === "active" && item.item_type === "stock" && item.unit_active !== false
          && ["manufactured","mixed"].includes(item.procurement_mode)) && <p role="note" className="text-sm text-muted-foreground">{t("noEligibleProducts")}</p>}
        <fieldset className="grid gap-3 rounded-md border p-3 sm:grid-cols-3"><legend className="px-1 text-sm font-medium">{t("filters")}</legend>
          <label>{t("site")}<select className="block w-full rounded border bg-background p-2" value={siteFilter} onChange={e => setFilterSite(e.target.value)}>
            <option value="">{t("allSites")}</option>{c.sites.map(s => <option key={s.id} value={s.id}>{s.code} · {s.name}</option>)}</select></label>
          <label>{t("product")}<select className="block w-full rounded border bg-background p-2" value={itemFilter} onChange={e => setFilterItem(e.target.value)}>
            <option value="">{t("allProducts")}</option>{c.items.filter(i => ["manufactured", "mixed"].includes(i.procurement_mode)).map(i => <option key={i.id} value={i.id}>{i.code} · {i.name}</option>)}</select></label>
          <label>{t("status")}<select className="block w-full rounded border bg-background p-2" value={filterState} onChange={e => setFilterState(e.target.value)}>
            <option value="">{t("allStates")}</option>{["draft", "submitted", "approved", "rejected"].map(state => <option key={state} value={state}>{t(`state.${state}`)}</option>)}</select></label>
        </fieldset>
        <p role="status" className="text-sm text-muted-foreground">{t("listCount", { count: visibleBoms.length, total: listing.data.length })}</p>
        <LedgerList<ProductionBomSummary> id="prod-boms" rows={visibleBoms} rowKey={b => b.id} scope={[siteFilter, itemFilter, filterState].join("|")} label={t("tab.boms")}
          empty={t(listing.data.length ? "noFilteredBoms" : "noBoms")} columns={[
            { key: "code", label: t("list.code"), kind: "primary", text: b => `${b.code} · ${t("revision", { number: b.revision })}`,
              cell: b => <Button variant="link" className="h-auto whitespace-normal p-0 text-left max-md:min-h-11" disabled={pending} onClick={() => void open(b.id)}>{b.code} · {t("revision", { number: b.revision })}</Button> },
            text("item", t("product"), itemOf, { wide: true }),
            text("site", t("site"), b => c.sites.find(s => s.id === b.site_id)?.name),
            { key: "state", label: t("status"), text: b => t(`state.${b.state}`, { defaultValue: b.state }), external: { value: filterState, set: setFilterState, options: ["draft", "submitted", "approved", "rejected"].map(value => ({ value, label: t(`state.${value}`) })) } },
            ...(canReview ? [{ key: "actions", label: t("list.actions"), kind: "actions" as const, pin: "end" as const, cell: (b: ProductionBomSummary) => <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" className="max-md:min-h-11" disabled={pending} onClick={event => void loadReview(b.id, event.currentTarget)}>{t("validate")}</Button>
              {master && c.can_manage && b.state === "approved" && b.is_latest && <Button size="sm" variant="outline" className="max-md:min-h-11" disabled={pending} onClick={() => void perform("revise", { id: b.id, row_version: b.row_version }, select)}>{t("createRevision")}</Button>}
            </div> }] : []),
          ]} />
      </section>}

  </div>;
}
