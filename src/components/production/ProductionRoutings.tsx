import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router-dom";
import { LedgerList, text } from "@/components/ledger-grid";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { productionKeys, productionRoutingRequest as rpc } from "@/api/production";
import { useAuth } from "@/contexts/AuthContext";
import { usePersistentState } from "@/hooks/use-persistent-state";
import { ProductionRoutingReview } from "./ProductionRoutingReview";
import { ProductionOperationReuse } from "./ProductionOperationReuse";
import { formatDate, formatDateTime, formatDecimalText } from "@/lib/locale-format";
import { normalizeProductionMinutes, normalizeProductionQuantity, formatProductionFraction,
  type ProductionRouting, type ProductionRoutingContext, type ProductionRoutingSummary, type ProductionRoutingCalculation } from "@/lib/production";

type OperationInput = { name: string; binding_id: string; binding_version: number; setup_minutes: string; run_minutes: string };
const blankOperation = (): OperationInput => ({ name: "", binding_id: "", binding_version: 0, setup_minutes: "0", run_minutes: "" });

export function ProductionRoutings({ tenant, mode = "prepare" }: { tenant: string; mode?: "prepare" | "report" | "history" | "review" }) {
  const { t } = useTranslation("production");
  const client = useQueryClient();
  const { user } = useAuth();
  const key = [...productionKeys.scope(tenant), "routings"];
  const context = useQuery({ queryKey: [...key, "context"], queryFn: () => rpc<ProductionRoutingContext>(tenant, "context"), retry: false });
  const listing = useQuery({ queryKey: [...key, "list"], retry: false, queryFn: async () => {
    const rows: ProductionRoutingSummary[] = []; const seen = new Set<string>();
    let after: { code: string; id: string } | undefined;
    for (;;) {
      const page = await rpc<{ tenant_id: string; rows: ProductionRoutingSummary[] }>(tenant, "list", after ? { after } : {});
      for (const row of page.rows) { if (seen.has(row.id)) throw new Error(t("paginationError")); seen.add(row.id); rows.push(row); }
      if (page.rows.length < 100) return rows;
      const last = page.rows[page.rows.length - 1]; after = { code: last.code, id: last.id };
    }
  } });
  const [selected, select] = useState<ProductionRouting | "new" | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [review, setReview] = useState<ProductionRouting | null>(null);
  const [dirty, setDirty] = useState(false);
  const [calculating, setCalculating] = useState(false);
  const reviewTrigger = useRef<HTMLButtonElement | null>(null);
  const [filter, setFilter] = usePersistentState<string>(`production:${tenant}:${user?.id ?? ""}:routings:${mode}:state`, mode === "review" ? "submitted" : "");
  // Le tableau de bord demande les fiches soumises : son lien prime sur le dernier filtre choisi.
  const asked = useSearchParams()[0].get("state");
  useEffect(() => { if (asked) setFilter(asked); }, [asked, setFilter]);
  const busy = useRef(false);
  const request = useRef<{ signature: string; id: string } | null>(null);
  async function open(id: string) {
    if (busy.current) return;
    busy.current = true; setPending(true); setError(""); setSuccess("");
    try { select(await rpc<ProductionRouting>(tenant, "read", { id })); }
    catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
    finally { busy.current = false; setPending(false); }
  }
  async function loadReview(id: string, trigger?: HTMLButtonElement | null) {
    if (busy.current || dirty || calculating) return;
    if (trigger) reviewTrigger.current = trigger;
    busy.current = true; setPending(true); setError("");
    try { setReview(await rpc<ProductionRouting>(tenant, "read", { id })); }
    catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
    finally { busy.current = false; setPending(false); }
  }
  async function perform(action: string, data: Record<string, unknown>) {
    if (busy.current) return;
    busy.current = true; setPending(true); setError(""); setSuccess("");
    const signature = JSON.stringify({ action, data });
    if (request.current?.signature !== signature) request.current = { signature, id: crypto.randomUUID() };
    try {
      const saved = await rpc<ProductionRouting>(tenant, action, { ...data, request_id: request.current.id });
      request.current = null; setReview(null); setSuccess(t(action === "reuse_operation" ? "reuse.saved" : action === "create_from_template" ? "template.saved" : `routings.success.${action}`, { code: saved.code }));
      const showDocument = ["create", "save", "revise", "create_from_template"].includes(action) || (selected && selected !== "new" && selected.id === saved.id);
      if (showDocument) select(saved);
      await client.invalidateQueries({ queryKey: productionKeys.scope(tenant) });
      if (showDocument) {
        try { select(await rpc<ProductionRouting>(tenant, "read", { id: saved.id })); }
        catch (failure) { setError(t("routings.savedReadFailed", { message: failure instanceof Error ? failure.message : String(failure) })); }
      }
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
    finally { busy.current = false; setPending(false); }
  }
  if (context.isError || listing.isError) return <div role="alert"><p>{(context.error ?? listing.error)?.message}</p>
    <Button onClick={() => { void context.refetch(); void listing.refetch(); }}>{t("retry")}</Button></div>;
  if (!context.data || !listing.data) return <p role="status">{t("routings.loading")}</p>;
  const c = mode === "prepare" ? context.data : { ...context.data, can_manage: false };
  const reviewEnabled = (mode === "prepare" || mode === "review") && typeof context.data.can_approve === "boolean";
  const stateFilter = ["draft", "submitted", "approved", "rejected"].includes(filter) ? filter : "";
  // La fiche la plus récente d'abord : c'est celle que l'on vient de préparer.
  const rows = listing.data.filter(row => !stateFilter || row.state === stateFilter).reverse();
  return <section className="min-w-0 space-y-4" aria-label={t(mode === "prepare" ? "routings.title" : `routings.${mode}Title`)}>
    <p className="text-sm text-muted-foreground">{t(mode === "prepare" ? "routings.intro" : `routings.${mode}Intro`)}</p>
    {error && !review && <div role="alert"><p>{error}</p>{selected && selected !== "new" &&
      <Button variant="outline" disabled={pending} onClick={() => void open(selected.id)}>{t("routings.reload")}</Button>}</div>}
    {success && <p role="status">{success}</p>}
    {review && <ProductionRoutingReview key={`${review.id}:${review.row_version}`} routing={review} context={context.data} userId={user?.id}
      pending={pending} error={error} returnFocusRef={reviewTrigger} onClose={() => { setReview(null); setError(""); }}
      onRefresh={() => void loadReview(review.id)} onAction={(action, data) => void perform(action, data)} />}
    {selected && selected !== "new" && reviewEnabled && <div className="flex flex-wrap items-center gap-2">
      <Button variant="outline" disabled={pending || dirty || calculating} onClick={event => void loadReview(selected.id, event.currentTarget)}>{t("validate")}</Button>
      {mode === "prepare" && context.data.can_manage && selected.state === "approved" && selected.is_latest && <Button variant="outline" disabled={pending || dirty || calculating}
        onClick={() => void perform("revise", { id: selected.id, row_version: selected.row_version })}>{t("createRevision")}</Button>}
      {dirty && <p role="note">{t("routingReview.saveBeforeDecision")}</p>}
    </div>}
    {mode === "prepare" && c.can_manage && selected && selected !== "new" && selected.state === "approved" &&
      <RoutingTemplateForm key={`template:${selected.id}:${selected.row_version}`} routing={selected} context={c} disabled={pending || calculating}
        onCreate={data => void perform("create_from_template", data)} />}
    {mode === "prepare" && c.can_manage && selected && selected !== "new" && selected.state === "draft" && selected.is_latest !== false &&
      <ProductionOperationReuse key={`operation:${selected.id}:${selected.row_version}`} tenant={tenant} routing={selected}
        disabled={pending || dirty || calculating || selected.operations.length >= 200} onCopy={data => void perform("reuse_operation", data)} />}
    {selected ? <RoutingEditor key={selected === "new" ? "new" : `${selected.id}:${selected.row_version}`} tenant={tenant}
      routing={selected === "new" ? null : selected} context={c} pending={pending} onSave={data => void perform(selected === "new" ? "create" : "save", data)}
      onDirtyChange={setDirty} onBusyChange={setCalculating}
      showCalculation={mode !== "history"} showHistory={mode !== "report"}
      onClose={() => { select(null); setError(""); setSuccess(""); }} /> : <>
      <div className="flex flex-wrap gap-2">{c.can_manage && <Button disabled={pending || !c.sources.length || !c.bindings.some(b => b.usable)} onClick={() => select("new")}>{t("routings.new")}</Button>}
        <Button variant="outline" disabled={pending || context.isFetching || listing.isFetching} onClick={() => { void context.refetch(); void listing.refetch(); }}>{t("refresh")}</Button>
        <Button asChild variant="outline"><Link to="/production/master-data?tab=resources">{t("resources.title")}</Link></Button></div>
      {mode === "prepare" && !c.sources.length && <p role="note">{t("routings.noSources")}</p>}
      {mode === "prepare" && !c.bindings.some(b => b.usable) && <p role="note">{t("routings.noResources")}</p>}
      <label className="block min-w-0 max-w-xs">{t("status")}<select className="block w-full min-w-0 rounded border bg-background p-2" value={stateFilter} onChange={event => { setFilter(event.target.value); }}>
        <option value="">{t("allStates")}</option>{["draft", "submitted", "approved", "rejected"].map(state => <option key={state} value={state}>{t(`state.${state}`)}</option>)}</select></label>
      <LedgerList<ProductionRoutingSummary> id="prod-routings" rows={rows} rowKey={row => row.id} scope={stateFilter} label={t("routings.title")}
        empty={t(listing.data.length ? "routings.noFiltered" : "routings.empty")} columns={[
          { key: "code", label: t("list.code"), kind: "primary", text: row => `${row.code} · ${t("revision", { number: row.revision })}`,
            cell: row => <Button variant="link" className="h-auto whitespace-normal p-0 text-left max-md:min-h-11" disabled={pending} onClick={() => void open(row.id)}>{row.code} · {t("revision", { number: row.revision })}</Button> },
          text("name", t("routings.name"), row => row.name, { wide: true }),
          { key: "state", label: t("status"), text: row => t(`state.${row.state}`), external: { value: stateFilter, set: setFilter, options: ["draft", "submitted", "approved", "rejected"].map(value => ({ value, label: t(`state.${value}`) })) } },
          ...(reviewEnabled ? [{ key: "actions", label: t("list.actions"), kind: "actions" as const, pin: "end" as const,
            cell: (row: ProductionRoutingSummary) => <Button size="sm" variant="outline" className="max-md:min-h-11" disabled={pending} onClick={event => void loadReview(row.id, event.currentTarget)}>{t("validate")}</Button> }] : []),
        ]} />
    </>}
  </section>;
}

function RoutingTemplateForm({ routing, context, disabled, onCreate }: { routing: ProductionRouting; context: ProductionRoutingContext;
  disabled: boolean; onCreate: (data: Record<string, unknown>) => void }) {
  const { t } = useTranslation("production");
  const [expanded, setExpanded] = useState(false);
  const [choice, setChoice] = useState("");
  const targets = context.sources.filter(b => b.site_id === routing.site_id && b.unit_id === routing.source_bom_snapshot.unit_id
    && b.base_quantity.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "") === routing.base_quantity.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, ""));
  const selected = targets.find(b => `${b.id}:${b.row_version}` === choice);
  return <section className="min-w-0 space-y-2"><Button variant="outline" disabled={disabled} aria-expanded={expanded} onClick={() => {
    if (!expanded) {
      const original = targets.find(b => b.id === routing.source_bom_id);
      setChoice(original ? `${original.id}:${original.row_version}` : "");
    }
    setExpanded(!expanded);
  }}>{t("template.open")}</Button>
    {expanded && <div className="space-y-3 rounded border p-3">
      <p>{t("template.description", { code: routing.code, revision: routing.revision, count: routing.operations.length })}</p>
      <label className="block min-w-0">{t("template.target")}<select disabled={disabled} value={selected ? choice : ""} className="block w-full min-w-0 rounded border bg-background p-2" onChange={e => setChoice(e.target.value)}>
        <option value="">{t("routings.chooseSource")}</option>{targets.map(b => <option key={b.id} value={`${b.id}:${b.row_version}`}>{b.code} · {t("revision", { number: b.revision })} · {b.item_name} · {b.site_name}</option>)}</select></label>
      {!targets.length && <p>{t("template.empty")}</p>}
      <Button disabled={disabled || !selected || routing.operations.some(o => !o.resource_valid)} onClick={() => {
        if (selected) onCreate({ template_id: routing.id, template_version: routing.row_version, source_bom_id: selected.id, source_bom_version: selected.row_version });
      }}>{t("template.create")}</Button>
    </div>}
  </section>;
}

function RoutingEditor({ tenant, routing, context, pending, onSave, onClose, showCalculation, showHistory, onDirtyChange, onBusyChange }: {
  tenant: string; routing: ProductionRouting | null; context: ProductionRoutingContext; pending: boolean;
  onSave: (data: Record<string, unknown>) => void; onClose: () => void;
  showCalculation: boolean; showHistory: boolean;
  onDirtyChange: (dirty: boolean) => void; onBusyChange: (busy: boolean) => void;
}) {
  const { t } = useTranslation("production");
  const [sourceId, setSource] = useState(routing?.source_bom_id ?? "");
  const [name, setName] = useState(routing?.name ?? "");
  const initialOperations = routing?.operations.map(op => ({ name: op.name, binding_id: op.binding_id, binding_version: op.binding_version,
    setup_minutes: op.setup_minutes, run_minutes: op.run_minutes })) ?? [blankOperation()];
  const [operations, setOperations] = useState<OperationInput[]>(initialOperations);
  const [quantity, setQuantity] = useState(routing?.base_quantity ?? "1");
  const [calculating, setCalculating] = useState(false);
  const [result, setResult] = useState<ProductionRoutingCalculation | null>(null);
  const [error, setError] = useState("");
  const calcBusy = useRef(false);
  const source = context.sources.find(s => s.id === sourceId);
  const provenance = routing?.source_bom_snapshot ?? source;
  const siteId = routing?.site_id ?? source?.site_id;
  const eligible = context.bindings.filter(b => b.usable && b.site_id === siteId);
  const resourcesValid = operations.every(op => eligible.some(b => b.id === op.binding_id && b.row_version === op.binding_version));
  const resourcesValidNow = useRef(resourcesValid);
  resourcesValidNow.current = resourcesValid;
  useEffect(() => { if (!resourcesValid) setResult(null); }, [resourcesValid]);
  const dirty = name !== (routing?.name ?? "") || JSON.stringify(operations) !== JSON.stringify(initialOperations);
  useEffect(() => { onDirtyChange(dirty); }, [dirty, onDirtyChange]);
  useEffect(() => () => { onDirtyChange(false); onBusyChange(false); }, [onDirtyChange, onBusyChange]);
  const disabled = pending || calculating;
  const validOps = operations.length > 0 && operations.every(op => op.name.trim() && normalizeProductionMinutes(op.setup_minutes) !== null
    && normalizeProductionMinutes(op.run_minutes) !== null && /[1-9]/.test(op.setup_minutes + op.run_minutes)
    && eligible.some(b => b.id === op.binding_id && b.row_version === op.binding_version));
  const editable = context.can_manage && (!routing || (routing.state === "draft" && routing.is_latest !== false));
  function changeOperation(index: number, patch: Partial<OperationInput>) { setOperations(operations.map((op, i) => i === index ? { ...op, ...patch } : op)); setResult(null); }
  function move(index: number, delta: number) { const next = [...operations]; [next[index], next[index + delta]] = [next[index + delta], next[index]]; setOperations(next); setResult(null); }
  return <div className="min-w-0 space-y-4 rounded border p-4">
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-3"><h2 className="min-w-0 break-words font-semibold">{routing ? `${routing.code} · ${t("revision", { number: routing.revision })}` : t("routings.new")}</h2>
      <Button variant="outline" disabled={disabled} onClick={onClose}>{t("backToList")}</Button></div>
    {routing && <dl className="flex flex-wrap gap-4 text-sm">
      <div><dt>{t("status")}</dt><dd>{t(`state.${routing.state}`)}</dd></div>
      {routing.created_by_name && <div><dt>{t("preparedBy")}</dt><dd>{routing.created_by_name}</dd></div>}
      {routing.approved_by_name && <div><dt>{t("approvedBy")}</dt><dd>{routing.approved_by_name}</dd></div>}
      {routing.valid_from && <div><dt>{t("validFrom")}</dt><dd>{formatDate(routing.valid_from)} → {routing.valid_until ? formatDate(routing.valid_until) : t("indefinite")}</dd></div>}
    </dl>}
    {routing?.source && <p>{t("routingReview.source", { code: routing.source.code, revision: routing.source.revision })}</p>}
    {routing && routing.state !== "draft" && <p role="note">{t("routingReview.frozen")}</p>}
    <form className="space-y-4" onSubmit={event => { event.preventDefault(); if (!editable || disabled || !validOps || !name.trim()) return;
      if (!routing && !source) return;
      onSave({ ...(routing ? { id: routing.id, row_version: routing.row_version } : { source_bom_id: source!.id, source_bom_version: source!.row_version }), name: name.trim(),
        operations: operations.map(op => ({ ...op, name: op.name.trim(), setup_minutes: normalizeProductionMinutes(op.setup_minutes), run_minutes: normalizeProductionMinutes(op.run_minutes) })) });
    }}>
      {!routing && <label className="block min-w-0">{t("routings.source")}<select className="block w-full min-w-0 rounded border bg-background p-2" required disabled={disabled || !editable} value={sourceId}
        onChange={event => { const value = event.target.value; const selected = context.sources.find(s => s.id === value); setSource(value);
          setName(selected ? t("routings.defaultName", { product: selected.item_name }) : ""); setOperations([blankOperation()]); setResult(null); }}>
        <option value="">{t("routings.chooseSource")}</option>{context.sources.map(s => <option key={s.id} value={s.id}>{s.code} · {t("revision", { number: s.revision })} · {s.item_name} · {s.site_name}</option>)}</select></label>}
      {(routing || source) && <div className="rounded border bg-muted p-3 text-sm space-y-1">
        <p>{t("routings.inherited", { product: routing?.item_name ?? source?.item_name, site: routing?.site_name ?? source?.site_name,
          quantity: formatDecimalText(routing?.base_quantity ?? source!.base_quantity), unit: routing?.unit_name ?? source?.unit_name })}</p>
        <p>{t("routings.sourceReference", { code: provenance?.code, revision: provenance?.revision, version: provenance?.row_version })}</p>
        <p>{t("routings.sourcePeriod", { from: formatDate(provenance?.valid_from),
          until: provenance?.valid_until ? formatDate(provenance.valid_until) : t("indefinite") })}</p>
      </div>}
      <label className="block min-w-0">{t("routings.name")}<Input required maxLength={160} value={name} disabled={disabled || !editable} onChange={event => { setName(event.target.value); setResult(null); }} /></label>
      <p className="text-sm text-muted-foreground">{t("routings.timeRule")}</p>
      <ol className="space-y-4">{operations.map((op, index) => {
        const selected = context.bindings.find(b => b.id === op.binding_id);
        const stale = !!op.binding_id && (!selected?.usable || selected.row_version !== op.binding_version || selected.site_id !== siteId);
        const original = routing?.operations.find(value => value.binding_id === op.binding_id);
        return <li key={index}><fieldset className="space-y-3 rounded border p-3" disabled={disabled || !editable}>
          <legend>{t("routings.operation", { number: (index + 1) * 10 })}</legend>
          <div className="grid min-w-0 gap-3 sm:grid-cols-2">
            <label className="block min-w-0">{t("routings.operationName")}<Input required maxLength={160} value={op.name} onChange={event => changeOperation(index, { name: event.target.value })} /></label>
            <label className="block min-w-0">{t("routings.workCenter")}<select className="block w-full min-w-0 rounded border bg-background p-2" required value={op.binding_id} onChange={event => {
              const b = eligible.find(value => value.id === event.target.value); changeOperation(index, { binding_id: event.target.value, binding_version: b?.row_version ?? 0 });
            }}><option value="">{t("resources.chooseSource")}</option>
              {op.binding_id && !eligible.some(b => b.id === op.binding_id) && <option value={op.binding_id}>{original?.resource_snapshot.code ?? selected?.source_snapshot.code ?? t("routings.unavailableSource")}</option>}
              {eligible.map(b => <option key={b.id} value={b.id}>{b.source_snapshot.code} · {b.source_snapshot.name} · {t("versionNumber", { number: b.source_snapshot.version })}</option>)}</select></label>
            <label className="block min-w-0">{t("routings.setup")}<Input inputMode="decimal" required value={op.setup_minutes} aria-invalid={normalizeProductionMinutes(op.setup_minutes) === null} onChange={event => changeOperation(index, { setup_minutes: event.target.value })} /></label>
            <label className="block min-w-0">{t("routings.run")}<Input inputMode="decimal" required value={op.run_minutes} aria-invalid={normalizeProductionMinutes(op.run_minutes) === null} onChange={event => changeOperation(index, { run_minutes: event.target.value })} /></label>
          </div>
          {stale && <p role="alert">{t("routings.staleResource")}</p>}
          {stale && selected?.usable && selected.site_id === siteId && <Button type="button" variant="outline" onClick={() => changeOperation(index, { binding_version: selected.row_version })}>{t("routings.acceptResource")}</Button>}
          {editable && <div className="flex flex-wrap gap-2"><Button type="button" variant="outline" disabled={disabled || index === 0} onClick={() => move(index, -1)}>{t("routings.up", { number: (index + 1) * 10 })}</Button>
            <Button type="button" variant="outline" disabled={disabled || index === operations.length - 1} onClick={() => move(index, 1)}>{t("routings.down", { number: (index + 1) * 10 })}</Button>
            <Button type="button" variant="outline" disabled={disabled || operations.length <= 1} onClick={() => { setOperations(operations.filter((_, i) => i !== index)); setResult(null); }}>{t("routings.remove", { number: (index + 1) * 10 })}</Button></div>}
        </fieldset></li>;
      })}</ol>
      {editable && <div className="flex flex-wrap gap-2"><Button type="button" variant="outline" disabled={disabled || operations.length >= 200 || !siteId} onClick={() => { setOperations([...operations, blankOperation()]); setResult(null); }}>{t("routings.add")}</Button>
        <Button disabled={disabled || !validOps || !name.trim() || (!routing && !source)}>{t("saveDraft")}</Button></div>}
    </form>
    {routing && showCalculation && <section className="space-y-3" aria-label={t("routings.calculation")}>
      {dirty && <p role="note">{t("saveBeforeCalculation")}</p>}
      <form className="flex flex-wrap items-end gap-3" onSubmit={async event => { event.preventDefault(); const normalized = normalizeProductionQuantity(quantity);
        if (!normalized || disabled || dirty || !resourcesValid || calcBusy.current) return;
        calcBusy.current = true; setCalculating(true); onBusyChange(true); setError(""); setResult(null);
        try {
          const calculated = await rpc<ProductionRoutingCalculation>(tenant, "calculate", { id: routing.id, row_version: routing.row_version, quantity: normalized });
          if (calculated.routing_id !== routing.id || calculated.row_version !== routing.row_version) throw new Error(t("calculationVersionMismatch"));
          if (resourcesValidNow.current) setResult(calculated);
        } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
        finally { calcBusy.current = false; setCalculating(false); onBusyChange(false); }
      }}>
        <label>{t("produceQuantity")}<Input inputMode="decimal" value={quantity} disabled={disabled} onChange={event => { setQuantity(event.target.value); setResult(null); }} /></label>
        <Button disabled={disabled || dirty || !resourcesValid || !normalizeProductionQuantity(quantity) || routing.operations.some(op => !op.resource_valid)}>{t("routings.calculate")}</Button>
      </form>
      {error && <p role="alert">{error}</p>}
      {result && <section aria-label={t("routings.total")} className="space-y-2">
        <p>{t("routings.calculationScope", { quantity: formatDecimalText(result.quantity), unit: routing.unit_name, code: routing.code, version: result.row_version })}</p>
        <Table aria-label={t("routings.calculation")}><TableHeader><TableRow><TableHead>{t("routings.operationName")}</TableHead><TableHead>{t("routings.minutes")}</TableHead></TableRow></TableHeader><TableBody>
          {result.operations.map(op => <TableRow key={op.position}><TableCell>{op.position} · {op.name}</TableCell><TableCell>{formatProductionFraction(op.minutes.numerator, op.minutes.denominator)}</TableCell></TableRow>)}
        </TableBody></Table>
        <p role="status">{t("routings.total")} : {formatProductionFraction(result.total_minutes.numerator, result.total_minutes.denominator)} {t("routings.minutes")}</p>
      </section>}
      <p className="text-sm text-muted-foreground">{t("routings.estimateHint")}</p>
    </section>}
    {showHistory && !!routing?.events?.length && <section aria-label={t("routings.history")}><h3 className="font-semibold">{t("routings.history")}</h3><ol>
      {routing.events.map(event => <li key={event.id}>{t(`routings.event.${event.action}`, { defaultValue: event.action })} · {event.actor_name ?? t("resources.unknownActor")} · {formatDateTime(event.created_at)}
        {event.snapshot?.reason && <p>{event.snapshot.reason}</p>}
        {event.snapshot?.operation_source && <p>{t("reuse.history", event.snapshot.operation_source)}</p>}
        {event.snapshot?.template_source && <p>{t("template.history", event.snapshot.template_source)}</p>}</li>)}
    </ol></section>}
  </div>;
}
