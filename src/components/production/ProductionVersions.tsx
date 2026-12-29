import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/contexts/AuthContext";
import { ProductionVersionSources } from "./ProductionVersionSources";
import { ProductionMaterialPaths } from "./ProductionMaterialPaths";
import { LedgerList, text } from "@/components/ledger-grid";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ProductionReviewPanel } from "./ProductionReviewPanel";
import { productionKeys, productionVersionRequest as rpc } from "@/api/production";
import { formatDate, formatDateTime, formatDecimalText } from "@/lib/locale-format";
import { formatProductionFraction, normalizeProductionQuantity, versionMatchesDemand,
  type ProductionVersion, type ProductionVersionContext, type ProductionVersionCalculation } from "@/lib/production";

export function ProductionVersions({ tenant, mode = "prepare" }: { tenant: string; mode?: "prepare" | "review" | "history" | "report" }) {
  const { t } = useTranslation("production");
  const { user } = useAuth();
  const client = useQueryClient();
  const key = [...productionKeys.scope(tenant), "versions"];
  const context = useQuery({ queryKey: [...key, "context"], queryFn: () => rpc<ProductionVersionContext>(tenant, "context"), retry: false });
  const listing = useQuery({ queryKey: [...key, "list"], retry: false, queryFn: async () => {
    const rows: ProductionVersion[] = []; const seen = new Set<string>();
    let after: { code: string; id: string } | undefined;
    for (;;) {
      const page = await rpc<{ tenant_id: string; rows: ProductionVersion[] }>(tenant, "list", after ? { after } : {});
      for (const row of page.rows) { if (seen.has(row.id)) throw new Error(t("paginationError")); seen.add(row.id); rows.push(row); }
      if (page.rows.length < 100) return rows;
      const last = page.rows[page.rows.length - 1]; after = { code: last.code, id: last.id };
    }
  } });
  const [selected, select] = useState<ProductionVersion | "new" | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [review, setReview] = useState<ProductionVersion | null>(null);
  const [filter, setFilter] = useState(mode === "review" ? "submitted" : "");
  const [calculation, setCalculation] = useState<ProductionVersionCalculation | null>(null);
  const [quantity, setQuantity] = useState("");
  const [date, setDate] = useState("");
  const [demandDate, setDemandDate] = useState("");
  const [demandQuantity, setDemandQuantity] = useState("");
  const [demandSite, setDemandSite] = useState("");
  const [demandProduct, setDemandProduct] = useState("");
  const [reason, setReason] = useState("");
  const [dirty, setDirty] = useState(false);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const busy = useRef(false);
  const request = useRef<{ signature: string; id: string } | null>(null);
  async function open(id: string, button?: HTMLButtonElement) {
    if (busy.current) return;
    busy.current = true; setPending(true); setError(""); setCalculation(null);
    try {
      const document = await rpc<ProductionVersion>(tenant, "read", { id });
      if (button) { trigger.current = button; setReview(document); setReason(""); }
      else {
        select(document); setDate(demandDate || document.valid_from); setQuantity(demandQuantity); setDirty(false);
      }
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
    finally { busy.current = false; setPending(false); }
  }
  async function perform(action: string, data: Record<string, unknown>) {
    if (busy.current) return;
    busy.current = true; setPending(true); setError(""); setSuccess(""); setCalculation(null);
    const signature = JSON.stringify({ action, data });
    if (request.current?.signature !== signature) request.current = { signature, id: crypto.randomUUID() };
    try {
      const saved = await rpc<ProductionVersion>(tenant, action, { ...data, request_id: request.current.id });
      request.current = null;
      const showDocument = ["create", "save"].includes(action) || !!(selected && selected !== "new" && selected.id === saved.id);
      if (!showDocument) setFilter("");
      setReview(null); if (showDocument) select(saved); setDirty(false);
      setSuccess(t("versions.saved", { code: saved.code, state: t(`state.${saved.state}`) }));
      await client.invalidateQueries({ queryKey: productionKeys.scope(tenant) });
      if (showDocument) {
        try { select(await rpc<ProductionVersion>(tenant, "read", { id: saved.id })); }
        catch (failure) { setError(t("versions.savedReadFailed", { message: failure instanceof Error ? failure.message : String(failure) })); }
      }
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
    finally { busy.current = false; setPending(false); }
  }
  async function calculate(v: ProductionVersion) {
    if (busy.current) return;
    busy.current = true; setPending(true); setError(""); setCalculation(null);
    try {
      const normalized = normalizeProductionQuantity(quantity)!;
      const result = await rpc<ProductionVersionCalculation>(tenant, "calculate", { id: v.id, row_version: v.row_version, date, quantity: normalized });
      const canonical = (value: string) => value.replace(/^0+(?=\d)/, "").replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
      if (result.version.id !== v.id || result.version.row_version !== v.row_version || result.date !== date
        || result.times.routing_id !== v.routing_id || result.times.row_version !== v.routing.row_version
        || result.requirements.bom_id !== v.bom_id || result.requirements.row_version !== result.version.bom.row_version
        || result.requirements.date !== date || result.times.tenant_id !== tenant || result.requirements.tenant_id !== tenant
        || [result.quantity, result.requirements.quantity, result.times.quantity].some(value => canonical(value) !== canonical(normalized))) {
        throw new Error(t("calculationVersionMismatch"));
      }
      const source = result.version.source_snapshot.routing;
      if (source.id !== v.routing_id || source.row_version !== result.times.row_version || source.operations.length !== result.times.operations.length
        || result.times.operations.some((op, i) => op.position !== source.operations[i].position)) throw new Error(t("calculationVersionMismatch"));
      setCalculation(result);
    }
    catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
    finally { busy.current = false; setPending(false); }
  }
  if (context.isError || listing.isError) return <div role="alert"><p>{(context.error ?? listing.error)?.message}</p>
    <Button variant="outline" onClick={() => { void context.refetch(); void listing.refetch(); }}>{t("retry")}</Button></div>;
  if (!context.data || !listing.data) return <p role="status">{t("versions.loading")}</p>;
  const c = context.data;
  const versions = listing.data;
  const sites = new Map<string, string>();
  const products = new Map<string, string>();
  if (mode === "report") {
    for (const v of versions) {
      if (!v.check.selectable) continue;
      sites.set(v.site_id, v.site_name);
      if (!demandSite || v.site_id === demandSite) products.set(v.item_id, `${v.item_code} · ${v.item_name}`);
    }
  }
  const visible = versions.filter(v => mode === "report"
    ? (!demandSite || v.site_id === demandSite) && (!demandProduct || v.item_id === demandProduct) && versionMatchesDemand(v, demandDate, demandQuantity)
    : !filter || v.state === filter).reverse();
  const contributor = review && !!user?.id && ([review.created_by, review.updated_by, review.submitted_by].includes(user.id)
    || !!review.events?.some(e => e.actor_id === user.id && ["create", "save", "submit"].includes(e.action)));
  const current = selected && selected !== "new" ? listing.data.find(v => v.id === selected.id) : undefined;
  const canCalculate = !!current?.check.selectable && current.row_version === (selected && selected !== "new" ? selected.row_version : -1);
  return <section aria-label={t("versions.title")} className="min-w-0 space-y-4">
    <p className="text-sm text-muted-foreground">{t(`versions.intro.${mode}`)}</p>
    {success && <p role="status">{success}</p>}
    {error && !review && <div role="alert"><p>{error}</p><Button variant="outline" disabled={pending} onClick={() => {
      if (selected && selected !== "new") void open(selected.id); void context.refetch(); void listing.refetch();
    }}>{t("retry")}</Button></div>}
    <div className="flex flex-wrap gap-3">
      <Button variant="outline" disabled={pending || dirty || context.isFetching || listing.isFetching} onClick={() => { setCalculation(null); void context.refetch(); void listing.refetch(); }}>{t("refresh")}</Button>
      {mode === "prepare" && c.can_manage && <Button disabled={pending || dirty || !c.boms.length || !c.routings.length} onClick={() => { select("new"); setDirty(false); setError(""); setSuccess(""); }}>{t("versions.create")}</Button>}
      {selected && <Button variant="outline" disabled={pending} onClick={() => { select(null); setDirty(false); setCalculation(null); }}>{t("backToList")}</Button>}
    </div>
    {selected === "new" || (selected && mode === "prepare" && selected.state === "draft" && c.can_manage)
      ? <VersionEditor key={selected === "new" ? "new" : `${selected.id}:${selected.row_version}`} context={c} version={selected === "new" ? null : selected}
        pending={pending} onDirtyChange={setDirty} onSave={data => void perform(selected === "new" ? "create" : "save", data)} />
      : selected && <div className="space-y-3 rounded border p-4">
        <h2 className="font-semibold">{selected.code} · {selected.name}</h2>
        <p>{selected.item_code} · {selected.item_name} · {selected.site_name} · {selected.unit_name}</p>
        <p>{t("versions.sources", { bom: selected.bom.code, br: selected.bom.revision, routing: selected.routing.code, rr: selected.routing.revision })}</p>
        <p>{formatDate(selected.valid_from)} → {selected.valid_until ? formatDate(selected.valid_until) : t("indefinite")}</p>
        <p>{t("versions.lots", { min: selected.lot_min ?? t("versions.unbounded"), max: selected.lot_max ?? t("versions.unbounded") })}</p>
        <p>{t(`state.${selected.state}`)} · {t(selected.active ? "versions.active" : "versions.inactive")}</p>
        {selected.approved_by_name && <p>{t("versions.approvedBy", { name: selected.approved_by_name })}</p>}
        <VersionCheck version={selected} />
        {mode === "history" && <ProductionVersionSources version={selected} />}
        {mode === "report" && <form className="flex flex-wrap items-end gap-3" onSubmit={e => { e.preventDefault(); void calculate(selected); }}>
          <label>{t("needDate")}<Input type="date" required disabled={pending} value={date} onChange={e => { setDate(e.target.value); setCalculation(null); }} /></label>
          <label>{t("quantity")}<Input inputMode="decimal" required disabled={pending} value={quantity} onChange={e => { setQuantity(e.target.value); setCalculation(null); }} /></label>
          <Button disabled={pending || !canCalculate || !date || !normalizeProductionQuantity(quantity) || !versionMatchesDemand(selected, date, quantity)}>{t("versions.calculate")}</Button>
          {date && quantity && !versionMatchesDemand(selected, date, quantity) && <p role="note">{t("versions.outsideDemand")}</p>}
        </form>}
        {mode === "history" && <ol className="space-y-2">{selected.events?.map(e => <li key={e.id} className="rounded border p-2">
          {t(`versions.events.${e.action}`)} · {formatDateTime(e.created_at)} · {e.actor_name || t("unknownActor")}
          {e.snapshot?.reason && <p>{e.snapshot.reason}</p>}</li>)}</ol>}
      </div>}
    {calculation && canCalculate && selected && selected !== "new" && calculation.version.id === selected.id && <div className="space-y-3 rounded border p-4" role="status">
      <h2 className="font-semibold">{t("versions.result", { code: calculation.version.code, quantity: calculation.quantity, date: formatDate(calculation.date) })}</h2>
      <ProductionMaterialPaths requirements={calculation.requirements} />
      <p>{t("versions.totalMinutes", { value: formatProductionFraction(calculation.times.total_minutes.numerator, calculation.times.total_minutes.denominator) })}</p>
      <details className="rounded border p-3"><summary className="cursor-pointer font-medium">{t("versions.operationTimes")}</summary>
        <ol className="mt-2 space-y-2">{calculation.times.operations.map((op, i) => {
          const routing = calculation.version.source_snapshot.routing;
          const source = routing.operations[i];
          return <li key={op.position} className="rounded border p-2 text-sm">
            <p className="font-medium">{op.position} · {op.name}</p>
            <p>{source.resource_snapshot.code} · {source.resource_snapshot.name}</p>
            <p>{t("versions.operationFormula", { setup: formatDecimalText(source.setup_minutes), run: formatDecimalText(source.run_minutes),
              quantity: formatDecimalText(calculation.quantity), base: formatDecimalText(routing.base_quantity), unit: routing.unit_name,
              minutes: formatProductionFraction(op.minutes.numerator, op.minutes.denominator) })}</p>
          </li>;
        })}</ol>
      </details>
      <p>{t("resources.unknownAvailability")}</p>
    </div>}
    {!selected && <>
      {mode === "report" ? <fieldset className="flex min-w-0 flex-wrap gap-3"><legend>{t("versions.demandFilters")}</legend>
        <label className="block min-w-0 flex-1">{t("site")}<select className="block w-full min-w-0 rounded border bg-background p-2" value={demandSite} disabled={pending} onChange={e => {
          const site = e.target.value;
          setDemandSite(site);
          if (site && !versions.some(v => v.check.selectable && v.site_id === site && v.item_id === demandProduct)) setDemandProduct("");
        }}>
          <option value="">{t("allSites")}</option>
          {demandSite && !sites.has(demandSite) && <option value={demandSite} disabled>{t("unavailableItem")}</option>}
          {Array.from(sites, ([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select></label>
        <label className="block min-w-0 flex-1">{t("product")}<select className="block w-full min-w-0 rounded border bg-background p-2" value={demandProduct} disabled={pending}
          onChange={e => { setDemandProduct(e.target.value); }}>
          <option value="">{t("allProducts")}</option>
          {demandProduct && !products.has(demandProduct) && <option value={demandProduct} disabled>{t("unavailableItem")}</option>}
          {Array.from(products, ([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select></label>
        <label className="block min-w-0 flex-1">{t("needDate")}<Input type="date" disabled={pending} value={demandDate} onChange={e => { setDemandDate(e.target.value); }} /></label>
        <label className="block min-w-0 flex-1">{t("quantity")}<Input inputMode="decimal" disabled={pending} value={demandQuantity} onChange={e => { setDemandQuantity(e.target.value); }} /></label>
        {demandQuantity.trim() && !normalizeProductionQuantity(demandQuantity) && <p role="alert">{t("quantityHint")}</p>}
      </fieldset> : <label>{t("status")}<select className="ml-3 rounded border bg-background p-2" value={filter} disabled={pending} onChange={e => { setFilter(e.target.value); }}>
        <option value="">{t("allStates")}</option>{["draft", "submitted", "approved", "rejected"].map(state => <option key={state} value={state}>{t(`state.${state}`)}</option>)}</select></label>}
      <LedgerList<ProductionVersion> id={mode === "report" ? "prod-versions-report" : "prod-versions"} rows={visible} rowKey={v => v.id} label={t("versions.title")}
        scope={[filter, demandSite, demandProduct, demandDate, demandQuantity].join("|")} rowClass={() => "align-top"}
        empty={t(mode === "report" ? "versions.noCandidate" : "versions.empty")} columns={[
          { key: "code", label: t("list.code"), kind: "primary", text: v => `${v.code} · ${v.name}`,
            cell: v => <Button variant="link" className="h-auto whitespace-normal p-0 text-left max-md:min-h-11" disabled={pending} onClick={() => void open(v.id)}>{v.code} · {v.name}</Button> },
          text("item", t("product"), v => v.item_name, { wide: true }),
          text("site", t("site"), v => v.site_name),
          ...(mode === "report" ? [
            text<ProductionVersion>("sources", t("list.sources"), v => t("versions.sources", { bom: v.bom.code, br: v.bom.revision, routing: v.routing.code, rr: v.routing.revision }), { wide: true }),
            text<ProductionVersion>("period", t("list.period"), v => t("sourceReview.period", { from: formatDate(v.valid_from), until: v.valid_until ? formatDate(v.valid_until) : t("indefinite") }), { sort: v => v.valid_from, wide: true }),
            text<ProductionVersion>("lots", t("list.lots"), v => `${t("versions.lots", { min: v.lot_min ? formatDecimalText(v.lot_min) : t("versions.unbounded"), max: v.lot_max ? formatDecimalText(v.lot_max) : t("versions.unbounded") })} · ${v.unit_name}`, { wide: true }),
          ] : [
            { key: "state", label: t("status"), text: (v: ProductionVersion) => t(`state.${v.state}`), external: { value: filter, set: setFilter, options: ["draft", "submitted", "approved", "rejected"].map(value => ({ value, label: t(`state.${value}`) })) } },
            text<ProductionVersion>("active", t("list.use"), v => t(v.active ? "versions.active" : "versions.inactive"), { filter: "values" }),
          ]),
          { key: "check", label: t("list.check"), filter: "values", text: v => t(v.check.consistent ? "versions.consistent" : "versions.inconsistent"), cell: v => <VersionCheck version={v} />, wide: true },
          ...(["prepare", "review"].includes(mode) ? [{ key: "actions", label: t("list.actions"), kind: "actions" as const, pin: "end" as const,
            cell: (v: ProductionVersion) => <Button size="sm" variant="outline" className="max-md:min-h-11" disabled={pending} onClick={event => void open(v.id, event.currentTarget)}>{t("validate")}</Button> }] : []),
        ]} />
    </>}
    {dirty && <p role="note">{t("versions.unsaved")}</p>}
    {selected && selected !== "new" && ["prepare", "review"].includes(mode) && <Button variant="outline" disabled={pending || dirty}
      onClick={event => void open(selected.id, event.currentTarget)}>{t("validate")}</Button>}
    {review && <ProductionReviewPanel title={t("versions.review", { code: review.code, state: t(`state.${review.state}`) })} description={t("independentReviewHint")}
      pending={pending} returnFocusRef={trigger} onClose={() => { setReview(null); setError(""); }} footer={<><Button variant="outline" disabled={pending} onClick={() => { setReview(null); setError(""); }}>{t("close")}</Button>
          {review.state === "draft" && c.can_manage && <Button disabled={pending || !review.check.consistent} onClick={() => void perform("submit", { id: review.id, row_version: review.row_version })}>{t("submit")}</Button>}
          {review.state === "submitted" && c.can_approve && <>
            <Button variant="outline" disabled={pending || !!contributor || !reason.trim()} onClick={() => void perform("reject", { id: review.id, row_version: review.row_version, reason: reason.trim() })}>{t("reject")}</Button>
            <Button disabled={pending || !!contributor || !review.check.consistent} onClick={() => void perform("approve", { id: review.id, row_version: review.row_version })}>{t("approve")}</Button></>}
          {review.state === "rejected" && c.can_manage && <Button disabled={pending || !reason.trim()} onClick={() => void perform("reopen", { id: review.id, row_version: review.row_version, reason: reason.trim() })}>{t("reopen")}</Button>}
          {review.state === "approved" && review.active && c.can_approve && <Button variant="destructive" disabled={pending || !reason.trim()} onClick={() => void perform("deactivate", { id: review.id, row_version: review.row_version, reason: reason.trim() })}>{t("versions.deactivate")}</Button>}</>}>
        {error && <div role="alert"><p>{error}</p><Button variant="outline" disabled={pending} onClick={() => void open(review.id, trigger.current ?? undefined)}>{t("retry")}</Button></div>}
        <div className="space-y-1">
          <h3 className="font-medium">{review.name}</h3>
          <p>{review.item_code} · {review.item_name} · {review.site_name}</p>
          <p>{t("versions.sources", { bom: review.bom.code, br: review.bom.revision, routing: review.routing.code, rr: review.routing.revision })}</p>
          <p>{t("sourceReview.period", { from: formatDate(review.valid_from), until: review.valid_until ? formatDate(review.valid_until) : t("indefinite") })}</p>
          <p>{t("versions.lots", { min: review.lot_min ?? t("versions.unbounded"), max: review.lot_max ?? t("versions.unbounded") })} · {review.unit_name}</p>
          {!review.active && <p>{t("versions.inactive")}</p>}
        </div>
        <ProductionVersionSources version={review} />
        <VersionCheck version={review} />
        {contributor && review.state === "submitted" && <p>{t("routingReview.contributor")}</p>}
        {["submitted", "rejected", "approved"].includes(review.state) && <label>{t("reason")}<Input maxLength={1000} disabled={pending} value={reason} onChange={e => setReason(e.target.value)} /></label>}
  </ProductionReviewPanel>}
  </section>;
}

function VersionCheck({ version }: { version: ProductionVersion }) {
  const { t } = useTranslation("production");
  return <div className="text-sm"><p>{t(version.check.consistent ? "versions.consistent" : "versions.inconsistent")}</p>
    {version.check.reasons.length > 0 && <ul>{version.check.reasons.map((reason, index) => <li key={`${reason}:${index}`}>{t(`versions.reasons.${reason}`)}</li>)}</ul>}</div>;
}

function VersionEditor({ version: v, context: c, pending, onSave, onDirtyChange }: {
  version: ProductionVersion | null; context: ProductionVersionContext; pending: boolean; onSave: (data: Record<string, unknown>) => void; onDirtyChange: (dirty: boolean) => void;
}) {
  const { t } = useTranslation("production");
  const [bomId, setBom] = useState(v?.bom_id ?? "");
  const [routingId, setRouting] = useState(v?.routing_id ?? "");
  // Capture observed versions. A background refresh must not silently accept changed sources.
  const [observed, setObserved] = useState({ bom: v?.source_snapshot.bom.row_version, routing: v?.source_snapshot.routing.row_version });
  const [name, setName] = useState(v?.name ?? "");
  const [from, setFrom] = useState(v?.valid_from ?? "");
  const [until, setUntil] = useState(v?.valid_until ?? "");
  const [min, setMin] = useState(v?.lot_min ?? ""); const [max, setMax] = useState(v?.lot_max ?? "");
  const bom = c.boms.find(b => b.id === bomId); const routing = c.routings.find(r => r.id === routingId);
  const compatible = !!bom && !!routing && bom.item_id === routing.item_id && bom.site_id === routing.site_id && bom.unit_id === routing.unit_id;
  const stale = !!bom && !!routing && (bom.row_version !== observed.bom || routing.row_version !== observed.routing);
  const suggestedFrom = bom && routing ? [bom.valid_from, routing.valid_from].sort().at(-1)! : "";
  const suggestedUntil = bom && routing ? [bom.valid_until, routing.valid_until].filter((date): date is string => !!date).sort()[0] ?? "" : "";
  const periodError = !!(from && until && until <= from) || !!(from && suggestedFrom && from < suggestedFrom)
    || !!(suggestedUntil && (!until || until > suggestedUntil));
  return <form className="space-y-4 rounded border p-4" onChange={() => onDirtyChange(true)} onSubmit={e => { e.preventDefault(); if (!compatible || stale || periodError) return;
    onSave({ ...(v ? { id: v.id, row_version: v.row_version } : {}), bom_id: bomId, bom_version: observed.bom,
      routing_id: routingId, routing_version: observed.routing, ...(name.trim() ? { name: name.trim() } : {}),
      ...(from ? { valid_from: from } : {}), ...(until ? { valid_until: until } : {}),
      lot_min: min ? normalizeProductionQuantity(min) : null, lot_max: max ? normalizeProductionQuantity(max) : null });
  }}>
    <h2 className="font-semibold">{v?.code ?? t("versions.create")}</h2>
      <label className="block min-w-0">{t("versions.bom")}<select className="block w-full min-w-0 rounded border bg-background p-2" required disabled={pending} value={bomId} onChange={e => {
      const selectedBom = c.boms.find(b => b.id === e.target.value);
      const candidates = c.routings.filter(r => selectedBom && r.item_id === selectedBom.item_id
        && r.site_id === selectedBom.site_id && r.unit_id === selectedBom.unit_id);
      const selectedRouting = candidates.length === 1 ? candidates[0] : undefined;
      setBom(e.target.value); setRouting(selectedRouting?.id ?? "");
      setFrom(selectedBom && selectedRouting ? [selectedBom.valid_from, selectedRouting.valid_from].sort().at(-1)! : "");
      setUntil(selectedBom && selectedRouting ? [selectedBom.valid_until, selectedRouting.valid_until]
        .filter((d): d is string => !!d).sort()[0] ?? "" : "");
      setObserved({ bom: selectedBom?.row_version, routing: selectedRouting?.row_version });
    }}><option value="">{t("versions.choose")}</option>{c.boms.map(b => <option key={b.id} value={b.id}>{b.code} · {t("revision", { number: b.revision })} · {b.item_name} · {b.site_name}</option>)}</select></label>
    <label className="block min-w-0">{t("versions.routing")}<select className="block w-full min-w-0 rounded border bg-background p-2" required disabled={pending || !bom} value={routingId} onChange={e => {
      const r = c.routings.find(r => r.id === e.target.value); setRouting(e.target.value); setObserved(old => ({ ...old, routing: r?.row_version }));
      if (bom && r) { setFrom([bom.valid_from, r.valid_from].sort().at(-1)!); setUntil([bom.valid_until, r.valid_until].filter((d): d is string => !!d).sort()[0] ?? ""); }
    }}><option value="">{t("versions.choose")}</option>{c.routings.filter(r => bom && r.item_id === bom.item_id && r.site_id === bom.site_id && r.unit_id === bom.unit_id).map(r => <option key={r.id} value={r.id}>{r.code} · {t("revision", { number: r.revision })} · {r.name}</option>)}</select></label>
    {bom && <p>{bom.item_name} · {bom.site_name} · {bom.unit_name}</p>}
    {compatible && <p>{t("versions.sourceBases", { bom: bom.base_quantity, routing: routing.base_quantity })}</p>}
    {bom && <p>{t("versions.sourcePeriod", { code: bom.code, revision: bom.revision, from: formatDate(bom.valid_from), until: bom.valid_until ? formatDate(bom.valid_until) : t("indefinite") })}</p>}
    {routing && <p>{t("versions.sourcePeriod", { code: routing.code, revision: routing.revision, from: formatDate(routing.valid_from), until: routing.valid_until ? formatDate(routing.valid_until) : t("indefinite") })}</p>}
    {stale && <div role="alert"><p>{t("versions.staleSources")}</p><Button type="button" variant="outline" onClick={() => { setObserved({ bom: bom?.row_version, routing: routing?.row_version }); onDirtyChange(true); }}>{t("versions.acceptSources")}</Button></div>}
    <label className="block min-w-0">{t("versions.name")}<Input maxLength={160} value={name} disabled={pending} onChange={e => setName(e.target.value)} placeholder={routing && bom ? `${routing.name} · ${bom.code}` : ""} /></label>
    <div className="grid min-w-0 gap-3 sm:grid-cols-2"><label className="block min-w-0">{t("validFrom")}<Input type="date" value={from} disabled={pending} onChange={e => setFrom(e.target.value)} /></label>
      <label className="block min-w-0">{t("validUntil")}<Input type="date" value={until} disabled={pending} onChange={e => setUntil(e.target.value)} /></label>
      <label className="block min-w-0">{t("versions.min")}<Input inputMode="decimal" value={min} disabled={pending} onChange={e => setMin(e.target.value)} /></label>
      <label className="block min-w-0">{t("versions.max")}<Input inputMode="decimal" value={max} disabled={pending} onChange={e => setMax(e.target.value)} /></label></div>
    <p className="text-sm text-muted-foreground">{t("versions.defaults")}</p>
    {periodError && <p role="alert">{t("versions.periodError")}</p>}
    <Button disabled={pending || !compatible || stale || periodError || (!!min && !normalizeProductionQuantity(min)) || (!!max && !normalizeProductionQuantity(max))}>{t("saveDraft")}</Button>
  </form>;
}
