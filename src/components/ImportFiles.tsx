import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";
import { formatNumber } from "@/lib/locale-format";
import { importSteps, nextImportAction } from "@/lib/import-steps";
import { suggestTec, TEC, type TecShare } from "@/lib/customs-tec";
import { INVENTORY_QUERY_KEYS } from "@/lib/inventory-cache";
import { appConfirm } from "@/lib/app-dialogs";
import { Table } from "@/components/ui/table";
import { useMemo, useRef, useState } from "react";
import type React from "react";
import { useBaseCurrency } from "@/hooks/use-exchange-rates";
import { Attachments } from "@/components/Attachments";
import { DocumentPrintButtons, documentFileName } from "@/components/DocumentDetail";
import { useProcurementSettings } from "@/hooks/use-procurement-data";
import { printNotes, printSignatures } from "@/lib/purchase-print";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { apiDelete, apiGet, apiPatch, apiPost, isApiEnabled } from "@/api/client";
import { useTenantId } from "@/hooks/use-tenant";
import { useMyAccess } from "@/hooks/use-my-access";
import { cn } from "@/lib/utils";
import { ShipmentTracking, TrackingBadge, trackingLabel, useTrackingStatus } from "@/components/ShipmentTracking";
import { ImportCostReports, ImportFileProcess, ImportTransfers } from "@/components/ImportProcess";
import { ExportMenu } from "@/components/ExportMenu";
import { day, LedgerList, quantity, text } from "@/components/ledger-grid";
import { ListSearch, MissingDocument } from "@/components/ListSearch";
import { Dialog, DialogTitle } from "@/components/ui/dialog";
import { SidePanelContent } from "@/components/ui/side-panel";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { rowButton, useAddress } from "@/hooks/use-address";
import { dateFr } from "@/lib/document-pdf";
import { IMPORT_VIEWS, inImportView, isImportView, type ImportView } from "@/lib/import-overview";
import { IMPORT_FILE_STATUS } from "@/lib/purchase-status";
import { matchesText } from "@/lib/search-text";
import { exportTable } from "@/lib/table-export";

/*
 * Dossiers d'importation (V129, lot I2) : commandes rattachées, lignes reçues, frais d'approche (factures du transitaire,
 * du transporteur, de l'assureur, de la douane), estimation des droits UEMOA, répartition dans le coût du stock (part en
 * stock : coût moyen relevé, 311 / 6031 en inventaire permanent ; part consommée : en charges). Droit procurement.import.
 */
const db = supabase as any;
const P = "/api/v1/procurement";
const fmt = (n: number) => formatNumber(Number(n || 0));
const today = () => new Date().toISOString().slice(0, 10);
const TRANSPORT: Record<string, string> = lazyValue(() => ({ sea: tr("procurement:shared.sea"), air: tr("procurement:shared.air"), road: tr("procurement:shared.road"), rail: tr("procurement:shared.rail"), multimodal: tr("procurement:import_files.multimodal") }));
const BASIS: Record<string, string> = lazyValue(() => ({ value: tr("procurement:shared.value"), quantity: tr("procurement:shared.quantity"), weight: tr("procurement:import_files.weight"), volume: tr("procurement:import_files.volume") }));

async function check<T>(p: PromiseLike<{ data: T; error: unknown }>): Promise<T> {
  const { data, error } = await p;
  if (error) throw error;
  return data;
}

function useImportData<T>(key: unknown[], api: string | null, cloud: () => PromiseLike<{ data: T; error: unknown }>, enabled = true) {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: [...key, tenantId],
    enabled: Boolean(tenantId) && enabled,
    retry: false,
    queryFn: async (): Promise<T> => (isApiEnabled() && api ? apiGet<T>(api) : check<T>(cloud())),
  });
}

/** Dossiers de la société ; sur site `po_ids`, dans le nuage `orders`. */
export const useImportFiles = (enabled = true) => useImportData<any[]>(["import-files"], `${P}/import-files`,
  () => db.from("import_files").select("*, supplier:suppliers!import_files_supplier_id_fkey(name), forwarder:suppliers!import_files_forwarder_id_fkey(name), orders:import_file_orders(po_id)").order("created_at", { ascending: false }), enabled);

function useImportMutation<I>(run: (i: I) => Promise<unknown>, success: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: () => {
      for (const k of [...INVENTORY_QUERY_KEYS, "import-files", "import-file-costs", "import-file-lines", "import-file-allocations", "items", "journal-entries", "tracking-status", "shipment-timeline", "import-cost-report", "cost-comparison", "import-transfers", "consolidation-stock", "import-tec-suggestion"]) qc.invalidateQueries({ queryKey: [k] });
      toast.success(success);
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

export function ImportFiles({ suppliers, purchaseOrders }: { suppliers: any[]; purchaseOrders: any[] }) {
  const { t } = useTranslation(["procurement", "maintenance"]);
  const access = useMyAccess();
  const canEdit = access.data?.permissions.includes("procurement.import") ?? false;
  const files = useImportFiles();
  const [address, setAddress] = useAddress();
  const [search, setSearch] = useState("");
  const detailTrigger = useRef<HTMLButtonElement | null>(null);
  const open = (id: string, trigger: HTMLButtonElement | null = null) => { detailTrigger.current = trigger; setAddress({ file: id, section: null }); };
  const requested = address.get("view");
  const view: ImportView = isImportView(requested) ? requested : "all";
  // V188 : le dossier naît de la commande import (approbation) ; la saisie libre reste possible mais repliée,
  // préremplie depuis la fiche fournisseur et le pays de la société (plus de « BF » codé en dur).
  const { data: tenantId } = useTenantId();
  const importSettings = useQuery({ queryKey: ["import-settings", tenantId], enabled: Boolean(tenantId),
    queryFn: async (): Promise<any> => isApiEnabled() ? apiGet<any>(`${P}/import-settings`)
      : (await check<any[]>(db.from("import_settings").select("*").limit(1)))[0] ?? null });
  const homeCountry: string = importSettings.data?.home_country ?? "";
  const [manual, setManual] = useState(false);
  const [form, setForm] = useState({ supplier_id: "", forwarder_id: "", incoterm: "", transport_mode: "", bill_of_lading: "", destination_country: "", tec_category: "", eta: "" });
  const pickSupplier = (id: string) => {
    const sup = suppliers.find((x) => x.id === id);
    setForm((f) => ({ ...f, supplier_id: id, forwarder_id: sup?.default_forwarder_id ?? f.forwarder_id,
      transport_mode: sup?.default_transport_mode ?? f.transport_mode, incoterm: sup?.default_incoterm ?? f.incoterm }));
  };
  const create = useImportMutation(async () => {
    const body = { ...form, forwarder_id: form.forwarder_id || null, incoterm: form.incoterm || null, transport_mode: form.transport_mode || null,
      destination_country: (form.destination_country || homeCountry) || null,
      tec_category: form.tec_category === "" ? null : Number(form.tec_category), eta: form.eta || null, bill_of_lading: form.bill_of_lading || null };
    // Le dossier créé s'ouvre aussitôt (pas de recherche dans la liste).
    const created: any = isApiEnabled() ? await apiPost(`${P}/import-files`, body)
      : await check(db.from("import_files").insert({ ...body, tenant_id: (await db.from("profiles").select("tenant_id").limit(1).single()).data?.tenant_id }).select("id"));
    const newId = Array.isArray(created) ? created[0]?.id : created?.id;
    if (newId) open(newId);
    return created;
  }, t("import_files.import_file_opened"));
  const tracking = useTrackingStatus();
  const trackingById = new Map((tracking.data ?? []).map((t: any) => [t.import_file_id, t]));
  const list = (files.data ?? []).map((f: any) => { const tracked = trackingById.get(f.id); return { ...f, supplier_name: f.supplier_name ?? f.supplier?.name,
    po_ids: f.po_ids ?? (f.orders ?? []).map((o: any) => o.po_id), origin: f.origin_country ?? suppliers.find((s) => s.id === f.supplier_id)?.country ?? null,
    tracking_state: tracked?.tracking_state, delay_days: tracked?.delay_days, departure_date: tracked?.departure_date ?? null, departure_class: tracked?.departure_class ?? null }; });
  const orderNumbers = (f: any) => f.po_ids.map((id: string) => purchaseOrders.find((p) => p.id === id)?.po_number).filter(Boolean).join(", ");
  const shown = list.filter((f) => inImportView(f, view) && matchesText(search, [f.file_number, f.supplier_name, f.bill_of_lading, f.containers, f.vessel, orderNumbers(f)]));
  // Dossier ouvert depuis une commande (V131) : fournisseur, Incoterm, date prévue et commande repris, sans ressaisie.
  const linked = new Set(list.flatMap((f) => f.po_ids));
  const openable = purchaseOrders.filter((p) => !linked.has(p.id) && ["approved", "ordered", "partially_received", "received"].includes(p.status))
    .sort((a, b) => Number(b.supply_type === "import") - Number(a.supply_type === "import"));
  const fromPo = useImportMutation(async (poId: string) => isApiEnabled() ? apiPost(`${P}/purchase-orders/${poId}/import-file`, {})
    : check(db.rpc("create_import_file_from_po", { _po: poId })), t("import_files.import_file_opened_order"));
  const current = list.find((f) => f.id === address.get("file")) ?? null;
  const views: Record<ImportView, string> = { all: t("import_files.view_all"), in_transit: t("shared.in_transit"), late: t("import_files.view_late"), customs: t("import_files.view_customs"),
    to_allocate: t("import_files.view_to_allocate"), done: t("import_files.view_done") };

  return (
    <div className="space-y-3" data-testid="import-files">
      {canEdit && (
        <div className="bg-card border border-border rounded-lg p-3 grid grid-cols-1 sm:flex sm:flex-wrap sm:items-end gap-3" data-testid="import-file-form">
          <p className="basis-full text-muted-foreground text-[11px]">{t("import_files.approved_import_order_opens_file")}</p>
          {openable.length > 0 && <div className="min-w-0 max-w-full space-y-1 "><Label className="block text-xs" htmlFor="imp-from-po">{t("import_files.open_file_order_pre_filled")}</Label>
            <select id="imp-from-po" className="min-w-0 max-w-full h-11 px-2 rounded-md border border-input bg-background text-base w-full sm:h-8 sm:text-xs sm:w-auto sm:max-w-[16rem]" value="" disabled={fromPo.isPending}
              onChange={(e) => e.target.value && fromPo.mutate(e.target.value)}>
              <option value="">{t("import_files.order")}</option>{openable.map((p) => <option key={p.id} value={p.id}>{p.po_number} · {p.supplier?.name ?? ""}</option>)}</select></div>}
          <Button type="button" size="sm" variant="outline" className="h-11 text-sm sm:h-8 sm:text-xs" aria-expanded={manual} aria-controls="import-file-manual" onClick={() => setManual((m) => !m)}>{manual ? t("import_files.hide_file_without_order") : t("import_files.file_without_order")}</Button>
          {manual && <div id="import-file-manual" className="basis-full grid grid-cols-1 sm:flex sm:flex-wrap sm:items-end gap-3">
          <div className="min-w-0 max-w-full space-y-1"><Label className="block text-xs" htmlFor="imp-supplier">{t("import_files.supplier")}</Label>
            <select id="imp-supplier" className="min-w-0 max-w-full h-11 px-2 rounded-md border border-input bg-background text-base w-full sm:h-8 sm:text-xs sm:w-auto sm:max-w-[16rem]" value={form.supplier_id} onChange={(e) => pickSupplier(e.target.value)}>
              <option value="">{t("shared.select")}</option>{suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>
          <div className="min-w-0 max-w-full space-y-1"><Label className="block text-xs" htmlFor="imp-forwarder">{t("import_files.forwarder")}</Label>
            <select id="imp-forwarder" className="min-w-0 max-w-full h-11 px-2 rounded-md border border-input bg-background text-base w-full sm:h-8 sm:text-xs sm:w-auto sm:max-w-[16rem]" value={form.forwarder_id} onChange={(e) => setForm((f) => ({ ...f, forwarder_id: e.target.value }))}>
              <option value="">—</option>{suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>
          <div className="min-w-0 max-w-full space-y-1"><Label className="block text-xs" htmlFor="imp-incoterm">{t("shared.incoterm")}</Label>
            <Input id="imp-incoterm" className="h-11 text-base sm:h-8 sm:text-xs w-full sm:w-20 uppercase" value={form.incoterm} onChange={(e) => setForm((f) => ({ ...f, incoterm: e.target.value.toUpperCase() }))} /></div>
          <div className="min-w-0 max-w-full space-y-1"><Label className="block text-xs" htmlFor="imp-transport">{t("import_files.transport")}</Label>
            <select id="imp-transport" className="min-w-0 max-w-full h-11 px-2 rounded-md border border-input bg-background text-base w-full sm:h-8 sm:text-xs sm:w-auto sm:max-w-[16rem]" value={form.transport_mode} onChange={(e) => setForm((f) => ({ ...f, transport_mode: e.target.value }))}>
              <option value="">—</option>{Object.entries(TRANSPORT).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
          <div className="min-w-0 max-w-full space-y-1"><Label className="block text-xs" htmlFor="imp-bl">{t("import_files.bill_of_lading_awb")}</Label>
            <Input id="imp-bl" className="h-11 text-base sm:h-8 sm:text-xs w-full sm:w-36" value={form.bill_of_lading} onChange={(e) => setForm((f) => ({ ...f, bill_of_lading: e.target.value }))} /></div>
          <div className="min-w-0 max-w-full space-y-1"><Label className="block text-xs" htmlFor="imp-country">{t("import_files.customs_clearance_country")}</Label>
            <select id="imp-country" className="min-w-0 max-w-full h-11 px-2 rounded-md border border-input bg-background text-base w-full sm:h-8 sm:text-xs sm:w-auto sm:max-w-[16rem]" value={form.destination_country} onChange={(e) => setForm((f) => ({ ...f, destination_country: e.target.value }))}>
              <option value="">{homeCountry ? t("import_files.company_country", { home_country: homeCountry }) : "—"}</option><option value="BF">{t("import_files.burkina_faso")}</option><option value="CI">{t("import_files.cote_divoire")}</option></select></div>
          <div className="min-w-0 max-w-full space-y-1"><Label className="block text-xs" htmlFor="imp-tec">{t("import_files.cet_category")}</Label>
            <select id="imp-tec" className="min-w-0 max-w-full h-11 px-2 rounded-md border border-input bg-background text-base w-full sm:h-8 sm:text-xs sm:w-auto sm:max-w-[16rem]" value={form.tec_category} onChange={(e) => setForm((f) => ({ ...f, tec_category: e.target.value }))}>
              <option value="">{t("import_files.to_be_specified")}</option>{TEC.map((t) => <option key={t} value={t}>{t} %</option>)}</select></div>
          <div className="min-w-0 max-w-full space-y-1"><Label className="block text-xs" htmlFor="imp-eta">{t("import_files.expected_arrival_eta")}</Label>
            <Input id="imp-eta" type="date" className="h-11 text-base sm:h-8 sm:text-xs w-full sm:w-36" value={form.eta} onChange={(e) => setForm((f) => ({ ...f, eta: e.target.value }))} /></div>
          <Button size="sm" className="h-11 text-sm sm:h-8 sm:text-xs" disabled={!form.supplier_id || create.isPending} onClick={() => create.mutate(undefined)} data-testid="import-file-create">{t("import_files.open_file")}</Button>
          </div>}
        </div>
      )}
      <MissingDocument requested={address.get("file")} found={!!current} reading={files.isPending || files.isFetching || files.isError} />
      <div role="group" aria-label={t("import_files.views")} className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6" data-testid="import-views">
        {IMPORT_VIEWS.map((key) => { const count = list.filter((f) => inImportView(f, key)).length; return (
          <button key={key} type="button" aria-pressed={view === key} data-testid={`import-view-${key}`} onClick={() => setAddress({ view: key === "all" ? null : key })}
            className={cn("min-h-11 rounded-lg border border-border bg-card p-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", view === key && "border-primary bg-primary/5")}>
            <span className="block text-xs text-muted-foreground">{views[key]}</span>
            <span className={cn("block text-lg font-semibold tabular-nums", key === "late" && count > 0 && "text-destructive")}>{count}</span>
          </button>); })}
      </div>
      {files.isError ? <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">{t("shared.loading_unavailable")}
        <Button size="sm" variant="outline" onClick={() => void files.refetch()}>{t("common:actions.retry")}</Button></div> : (
      <div className="rounded-lg border border-border bg-card">
        <ListSearch value={search} onChange={setSearch} label={t("lists.search_import")} />
        <LedgerList<any> id="import-files" rows={shown} scope={`${view}|${search}`} rowKey={(f) => f.id} rowTestId="import-file-row" label={t("import_files.import_files")} onRow={(f) => open(f.id, rowButton(f.file_number))}
          empty={files.isPending ? t("shared.loading") : list.length ? t("lists.no_match") : t("import_files.no_import_files")}
          columns={[
            { key: "number", label: t("import_files.file"), kind: "primary", text: (f) => f.file_number, cell: (f) => <Button type="button" variant="link" className="h-auto min-h-11 max-w-full justify-start whitespace-normal break-words p-0 text-left font-mono md:min-h-0"
              onClick={(event) => { event.stopPropagation(); open(f.id, event.currentTarget); }}>{f.file_number}</Button> },
            text("supplier", t("shared.supplier"), (f) => f.supplier_name, { wide: true, cellClassName: "break-words" }),
            text("origin", t("import_files.origin"), (f) => f.origin, { filter: "values" }),
            text("transport", t("import_files.transport"), (f) => (f.transport_mode ? TRANSPORT[f.transport_mode] ?? f.transport_mode : null), { filter: "values" }),
            text("incoterm", t("shared.incoterm"), (f) => f.incoterm, { filter: "values" }),
            { ...day<any>("etd", t("import_files.etd"), (f) => f.departure_date), cell: (f) => <Departure file={f} /> },
            day("eta", t("import_files.eta"), (f) => f.eta),
            { key: "tracking", label: t("import_files.tracking"), filter: "values", text: (f) => trackingLabel(f.tracking_state), cell: (f) => <TrackingBadge state={f.tracking_state} delay={f.delay_days} /> },
            quantity("orders", t("shared.orders"), (f) => f.po_ids.length),
            text("status", t("shared.status"), (f) => IMPORT_FILE_STATUS[f.status] ?? f.status, { filter: "values" }),
          ]}
          tools={(all) => <ExportMenu size="sm" variant="outline" className="text-xs" data-testid="btn-export-csv" onPick={(format) => exportTable(format, all.map((f) => ({ numero: f.file_number, fournisseur: f.supplier_name ?? "", origine: f.origin ?? "",
            transport: TRANSPORT[f.transport_mode] ?? f.transport_mode ?? "", incoterm: f.incoterm ?? "", depart: f.departure_date ?? "", arrivee: f.eta ?? "", suivi: trackingLabel(f.tracking_state) ?? "", retard: f.delay_days ?? "",
            commandes: orderNumbers(f), statut: IMPORT_FILE_STATUS[f.status] ?? f.status })),
            [{ key: "numero", header: t("import_files.file") }, { key: "fournisseur", header: t("shared.supplier") }, { key: "origine", header: t("import_files.origin") }, { key: "transport", header: t("import_files.transport") },
              { key: "incoterm", header: t("shared.incoterm") }, { key: "depart", header: t("import_files.etd") }, { key: "arrivee", header: t("import_files.eta") }, { key: "suivi", header: t("import_files.tracking") },
              { key: "retard", header: t("import_files.delay_days") }, { key: "commandes", header: t("shared.orders") }, { key: "statut", header: t("shared.status") }], "dossiers-import")}>{t("shared.export")}</ExportMenu>} />
      </div>)}
      {current && <Dialog open onOpenChange={(o) => { if (!o) setAddress({ file: null, section: null }); }}><SidePanelContent size="wide" readOnly returnFocusRef={detailTrigger}>
        <ImportFileDetail key={current.id} file={current} canEdit={canEdit} purchaseOrders={purchaseOrders} linked={linked} section={address.get("section")} onSection={(section) => setAddress({ section })} /></SidePanelContent></Dialog>}
    </div>
  );
}

/** Départ réel, estimé ou prévu : la nature de la date est toujours dite quand elle n'est pas réelle. */
function Departure({ file }: { file: any }) {
  const { t } = useTranslation("procurement");
  if (!file.departure_date) return <>—</>;
  return <>{dateFr(file.departure_date)}{file.departure_class !== "actual" && <span className="block text-xs text-muted-foreground">{file.departure_class === "estimated" ? t("shared.estimated") : t("tracking.planned")}</span>}</>;
}

function ImportStepper({ status }: { status: string }) {
  const { t } = useTranslation("procurement");
  const steps = importSteps(status);
  const next = nextImportAction(status);
  return (
    <div className="space-y-2" data-testid="import-steps">
      <ol aria-label={t("import_files.file_steps")} className="flex flex-col gap-1 sm:flex-row sm:flex-wrap sm:gap-0">
        {steps.map((s, i) => (
          <li key={s.status} aria-current={s.state === "current" ? "step" : undefined}
            className="flex min-h-11 items-center gap-2 text-xs sm:min-h-0 sm:after:mx-2 sm:after:text-muted-foreground sm:after:content-['›'] sm:last:after:content-none">
            <span aria-hidden className={cn("inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-[11px]",
              s.state === "done" && "border-success bg-success text-success-foreground",
              s.state === "current" && "border-primary bg-primary text-primary-foreground",
              s.state === "todo" && "border-border text-muted-foreground")}>{s.state === "done" ? <Check className="h-3 w-3" aria-hidden /> : i + 1}</span>
            <span className={cn(s.state === "current" ? "font-semibold" : s.state === "todo" && "text-muted-foreground")}>{s.label}
              <span className="sr-only">{s.state === "done" ? t("import_files.done") : s.state === "current" ? t("import_files.in_progress") : t("import_files.to_do")}</span></span>
          </li>
        ))}
      </ol>
      {next && <p className="text-xs text-muted-foreground" data-testid="import-next-step"><span className="font-medium text-foreground">{t("import_files.next_step")} </span>{next}</p>}
    </div>
  );
}

const SECTIONS = ["summary", "goods", "tracking", "costs", "documents"];

function ImportFileDetail({ file, canEdit, purchaseOrders, linked, section, onSection }: { file: any; canEdit: boolean; purchaseOrders: any[]; linked: Set<string>; section: string | null; onSection: (section: string) => void }) {
  const { t } = useTranslation("procurement");
  const base = useBaseCurrency();
  const { data: printSettings } = useProcurementSettings();
  const frozen = ["allocated", "closed"].includes(file.status);
  const editable = canEdit && !frozen;
  const id = file.id as string;
  const lines = useImportData<any[]>(["import-file-lines", id], `${P}/import-files/${id}/received-lines`, () => db.rpc("import_file_received_lines", { _file: id }));
  const costs = useImportData<any[]>(["import-file-costs", id], `${P}/import-files/${id}/costs`,
    () => db.from("import_file_costs").select("*, type:landed_cost_types(code, label, capitalize, allocation_basis), ap:ap_invoices(invoice_number)").eq("import_file_id", id).order("created_at"));
  const types = useImportData<any[]>(["landed-cost-types"], `${P}/landed-cost-types`, () => db.from("landed_cost_types").select("*").order("code"));
  const allocations = useImportData<any[]>(["import-file-allocations", id], `${P}/import-files/${id}/allocations`,
    () => db.from("import_file_allocations").select("*, item:items(name)").eq("import_file_id", id), frozen);
  const costRows = (costs.data ?? []).map((c: any) => ({ ...c, type_code: c.type_code ?? c.type?.code, type_label: c.type_label ?? c.type?.label,
    capitalize: c.capitalize ?? c.type?.capitalize, basis: c.allocation_basis ?? c.type_basis ?? c.type?.allocation_basis, ap_invoice_number: c.ap_invoice_number ?? c.ap?.invoice_number }));
  const received = lines.data ?? [];
  const goodsValue = received.reduce((t, l) => t + Number(l.value), 0);
  const freightInsurance = costRows.filter((c) => ["FRET", "ASSUR"].includes(c.type_code)).reduce((t, c) => t + Number(c.amount), 0);
  const cif = Math.round(goodsValue + freightInsurance);
  // Sans pays ou sans catégorie, pas d'estimation : supposer 0 % annoncerait des droits trop bas.
  const classified = file.destination_country != null && file.tec_category != null;

  const setStatus = useImportMutation(async (status: string) => isApiEnabled() ? apiPatch(`${P}/import-files/${id}`, { status })
    : check(db.from("import_files").update({ status }).eq("id", id).select("id")), t("import_files.file_status_updated"));
  const addOrder = useImportMutation(async (po_id: string) => isApiEnabled() ? apiPost(`${P}/import-files/${id}/orders`, { po_id })
    : check(db.from("import_file_orders").insert({ import_file_id: id, po_id, tenant_id: file.tenant_id }).select("po_id")), t("import_files.order_linked_file"));
  const removeOrder = useImportMutation(async (po_id: string) => isApiEnabled() ? apiDelete(`${P}/import-files/${id}/orders/${po_id}`)
    : check(db.from("import_file_orders").delete().eq("import_file_id", id).eq("po_id", po_id).select("po_id")), t("import_files.order_unlinked"));
  const addCost = useImportMutation(async (c: { cost_type_id: string; amount: number; description: string | null; allocation_basis: string | null }) =>
    isApiEnabled() ? apiPost(`${P}/import-files/${id}/costs`, c)
      : check(db.from("import_file_costs").insert({ ...c, import_file_id: id, tenant_id: file.tenant_id }).select("id")), t("import_files.cost_added_file"));
  const removeCost = useImportMutation(async (costId: string) => isApiEnabled() ? apiDelete(`${P}/import-files/${id}/costs/${costId}`)
    : check(db.from("import_file_costs").delete().eq("id", costId).select("id")), t("import_files.cost_removed"));
  const allocate = useImportMutation(async (date: string) => isApiEnabled() ? apiPost(`${P}/import-files/${id}/allocate`, { date })
    : check(db.rpc("allocate_import_costs", { _file: id, _date: date })), t("import_files.costs_allocated_stock_cost"));

  const [cost, setCost] = useState({ type: "", amount: "", description: "", basis: "" });
  const [allocDate, setAllocDate] = useState(today());
  const estimate = useImportData<any[]>(["customs-estimate", id, cif, file.destination_country, file.tec_category],
    `${P}/customs-estimate?country=${file.destination_country}&category=${file.tec_category}&cif=${cif}`,
    () => db.rpc("customs_estimate", { _country: file.destination_country, _tec_category: file.tec_category, _cif: cif }), cif > 0 && classified);
  const shares = useImportData<TecShare[]>(["import-tec-suggestion", id], `${P}/import-files/${id}/tec-suggestion`, () => db.rpc("import_file_tec_suggestion", { _file: id }));
  const tec = suggestTec(shares.data ?? []);
  const setCustoms = useImportMutation(async (v: { tec_category?: number | null; destination_country?: string | null }) => isApiEnabled() ? apiPatch(`${P}/import-files/${id}`, v)
    : check(db.from("import_files").update(v).eq("id", id).select("id")), t("import_files.customs_classification_file_saved"));
  // Une commande n'appartient qu'à un dossier : celles déjà rattachées ailleurs ne sont pas proposées.
  const linkable = purchaseOrders.filter((p) => p.supplier_id === file.supplier_id && !linked.has(p.id) && p.status !== "draft");
  const typeByCode = useMemo(() => new Map((types.data ?? []).map((t: any) => [t.code, t])), [types.data]);
  const addDuties = async () => {
    for (const e of (estimate.data ?? []).filter((x) => x.capitalize && Number(x.amount) > 0)) {
      const t = typeByCode.get(e.code);
      if (t) await addCost.mutateAsync({ cost_type_id: t.id, amount: Number(e.amount), description: `${e.label} (estimation, taux ${e.rate} %)`, allocation_basis: null });
    }
  };

  // Pièce du dossier : en-tête (dossier, fournisseur, connaissement, pays, commandes), lignes de frais, pied calculé.
  const fileDocument = () => {
    const title = t("import_files.import_file", { file_number: file.file_number });
    const capitalised = costRows.filter((c) => c.capitalize).reduce((t, c) => t + Number(c.amount), 0);
    const allCosts = costRows.reduce((t, c) => t + Number(c.amount), 0);
    const orders = file.po_ids.map((poId: string) => purchaseOrders.find((p) => p.id === poId)?.po_number ?? poId.slice(0, 8)).join(", ");
    return {
      title, fileName: documentFileName(title),
      header: [[t("shared.supplier"), file.supplier_name ?? "—"], [t("shared.status"), IMPORT_FILE_STATUS[file.status] ?? file.status],
        [t("shared.incoterm"), file.incoterm || "—"], [t("import_files.transport"), TRANSPORT[file.transport_mode] ?? file.transport_mode ?? "—"],
        [t("import_files.bill_of_lading"), file.bill_of_lading || "—"], [t("import_files.country_of_destination"), file.destination_country || "—"],
        [t("import_files.cet_category"), file.tec_category != null ? `${file.tec_category} %` : "—"], [t("shared.orders"), orders || "—"]] as [string, string][],
      columns: [{ label: t("import_files.cost_type") }, { label: t("shared.description") }, { label: t("import_files.invoice") }, { label: t("shared.status_2") }, { label: t("import_files.stock_cost") },
        { label: t("shared.amount_2", { base }), align: "right" as const }],
      rows: costRows.map((c) => [c.type_label ?? c.type_code ?? "—", c.description ?? "", c.ap_invoice_number ?? "—",
        c.is_estimate ? t("import_files.estimate") : t("shared.actual"), c.capitalize ? t("shared.yes") : t("import_files.no_expense"), fmt(Number(c.amount))]),
      footer: [[t("import_files.value_of_goods_received"), `${fmt(goodsValue)} ${base}`], [t("import_files.cif_value"), `${fmt(cif)} ${base}`],
        [t("import_files.file_costs"), `${fmt(allCosts)} ${base}`], [t("import_files.which_included_stock_cost"), `${fmt(capitalised)} ${base}`],
        [t("import_files.landed_cost_goods"), `${fmt(goodsValue + capitalised)} ${base}`, true]] as [string, string, boolean?][],
      currency: base, amountInWords: false, bankDetails: false, draft: false,
      notes: t("import_files.estimated_costs_never_allocated_only"),
      signatures: printSignatures(printSettings, "import_file"),
    };
  };

  const costTotal = costRows.reduce((sum, c) => sum + Number(c.amount), 0);
  const facts: [string, React.ReactNode][] = [
    [t("shared.supplier"), file.supplier_name ?? "—"], [t("import_files.forwarder"), file.forwarder_name ?? file.forwarder?.name ?? "—"],
    [t("import_files.origin"), file.origin ?? "—"], [t("import_files.country_of_destination"), file.destination_country ?? "—"],
    [t("import_files.transport"), TRANSPORT[file.transport_mode] ?? file.transport_mode ?? "—"], [t("shared.incoterm"), file.incoterm || "—"],
    [t("import_files.bill_of_lading_awb"), file.bill_of_lading || "—"], [t("import_files.vessel_containers"), [file.vessel, file.containers].filter(Boolean).join(" · ") || "—"],
    [t("import_files.etd"), <Departure key="etd" file={file} />], [t("import_files.eta"), file.eta ? dateFr(file.eta) : "—"],
    [t("import_files.value_of_goods_received"), `${fmt(goodsValue)} ${base}`], [t("import_files.file_costs"), `${fmt(costTotal)} ${base}`],
  ];
  const tab = section && SECTIONS.includes(section) ? section : "summary";
  // Les onglets restent montés : une saisie commencée ou un aperçu de fichier survit au changement d'onglet.
  const pane = "mt-0 space-y-4 data-[state=inactive]:hidden";
  return (
    <div className="min-w-0 space-y-4 pt-4" data-testid="import-file-detail">
      <div className="flex flex-wrap items-center gap-3 pr-10">
        <DialogTitle asChild><h3 className="min-w-0 flex-1 basis-60 break-words text-base font-semibold">{t("import_files.file_2", { file_number: file.file_number, supplier_name: file.supplier_name })}
          {file.bill_of_lading ? <span className="font-normal text-muted-foreground"> {t("import_files.bill_of_lading_2", { bill_of_lading: file.bill_of_lading })}</span> : null}</h3></DialogTitle>
        <TrackingBadge state={file.tracking_state} delay={file.delay_days} />
        {canEdit && file.status !== "closed" && (
          <select aria-label={t("import_files.file_status")} className="min-w-0 max-w-full h-8 px-2 rounded-md border border-input bg-background text-xs w-full sm:w-auto" value={file.status}
            onChange={(e) => setStatus.mutate(e.target.value)} disabled={file.status === "closed"}>
            {Object.entries(IMPORT_FILE_STATUS).filter(([v]) => v !== "allocated" || file.status === "allocated").filter(([v]) => !frozen || v === "allocated" || v === "closed")
              .map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        )}
        <DocumentPrintButtons build={fileDocument} disabled={!costs.isSuccess || !lines.isSuccess} testId="import-file-print" />
      </div>

      <ImportStepper status={file.status} />

      <Tabs value={tab} onValueChange={onSection}>
        <TabsList className="mb-4 h-auto flex-wrap justify-start">
          <TabsTrigger value="summary">{t("import_files.section_summary")}</TabsTrigger>
          <TabsTrigger value="goods">{t("import_files.section_goods")}</TabsTrigger>
          <TabsTrigger value="tracking">{t("import_files.tracking")}</TabsTrigger>
          <TabsTrigger value="costs">{t("import_files.section_costs")}</TabsTrigger>
          <TabsTrigger value="documents">{t("import_files.section_documents")}</TabsTrigger>
        </TabsList>

        <TabsContent forceMount value="summary" className={pane}>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm sm:grid-cols-3 lg:grid-cols-4" data-testid="import-facts">
            {facts.map(([label, value]) => <div key={label} className="min-w-0"><dt className="text-xs text-muted-foreground">{label}</dt><dd className="break-words font-medium">{value}</dd></div>)}
          </dl>
          <ImportFileProcess file={file} editable={canEdit && file.status !== "closed"} />
        </TabsContent>

        <TabsContent forceMount value="goods" className={pane}>
      <section className="space-y-2">
        <p className="text-xs font-medium">{t("import_files.orders_in_the_file")}</p>
        <div className="flex flex-wrap gap-2 text-xs">
          {file.po_ids.length === 0 && <span className="text-muted-foreground">{t("import_files.no_orders_linked")}</span>}
          {file.po_ids.map((poId: string) => {
            const po = purchaseOrders.find((p) => p.id === poId);
            return <span key={poId} className="inline-flex items-center gap-1 rounded border border-border px-2 py-0.5">{po?.po_number ?? poId.slice(0, 8)}
              {editable && <Button variant="ghost" type="button" aria-label={t("import_files.unlink", { po_number: po?.po_number ?? "" })} onClick={() => removeOrder.mutate(poId)}><Trash2 className="w-3 h-3" /></Button>}</span>;
          })}
          {editable && linkable.length > 0 && (
            <select aria-label={t("import_files.link_an_order")} className="min-w-0 max-w-full h-7 px-2 rounded-md border border-input bg-background text-xs w-full sm:w-auto" value="" onChange={(e) => e.target.value && addOrder.mutate(e.target.value)}>
              <option value="">{t("import_files.link_an_order_2")}</option>{linkable.map((p) => <option key={p.id} value={p.id}>{p.po_number}</option>)}</select>
          )}
        </div>
      </section>

      <section className="space-y-2">
        <p className="text-xs font-medium">{t("import_files.goods_received_value_order_cost")}</p>
        <Table aria-label={t("import_files.import_file_lines")} className="w-full text-xs" data-testid="import-file-lines">
          <thead className="text-muted-foreground"><tr><th className="text-left">{t("shared.receipt")}</th><th className="text-left">{t("shared.item")}</th><th className="text-right">{t("shared.quantity")}</th>
            <th className="text-right">{t("shared.value")}</th><th className="text-right">{t("import_files.weight_kg")}</th><th className="text-right">{t("import_files.volume_m")}</th></tr></thead>
          <tbody>
            {received.length === 0 && <tr><td colSpan={6} className="py-2 text-muted-foreground">{t("import_files.no_validated_receipts_orders_file")}</td></tr>}
            {received.map((l) => <tr key={l.gr_line_id} className="border-t border-border/50"><td>{l.gr_number}</td><td>{l.item_name}</td>
              <td className="text-right tabular-nums">{fmt(l.quantity)}</td><td className="text-right tabular-nums">{fmt(l.value)}</td>
              <td className="text-right tabular-nums">{fmt(l.weight)}</td><td className="text-right tabular-nums">{fmt(l.volume)}</td></tr>)}
          </tbody>
        </Table>
      </section>

      <ImportTransfers fileId={id} />
        </TabsContent>

        <TabsContent forceMount value="tracking" className={pane}>
          <ShipmentTracking file={file} canEdit={canEdit && file.status !== "closed"} />
        </TabsContent>

        <TabsContent forceMount value="costs" className={pane}>
      <section className="space-y-2">
        <p className="text-xs font-medium">{t("import_files.landed_costs")}</p>
        <Table aria-label={t("import_files.import_file_costs")} className="w-full text-xs" data-testid="import-file-costs">
          <thead className="text-muted-foreground"><tr><th className="text-left">{t("shared.type")}</th><th className="text-left">{t("shared.description")}</th><th className="text-left">{t("import_files.basis")}</th>
            <th className="text-left">{t("import_files.stock_cost")}</th><th className="text-right">{t("import_files.amount_excl_vat")}</th><th /></tr></thead>
          <tbody>
            {costRows.length === 0 && <tr><td colSpan={6} className="py-2 text-muted-foreground">{t("import_files.no_costs")}</td></tr>}
            {costRows.map((c) => <tr key={c.id} className="border-t border-border/50" data-testid="import-cost-row"><td>{c.type_label}</td><td>{c.description ?? ""}{c.ap_invoice_number ? ` · ${c.ap_invoice_number}` : ""}</td>
              <td>{BASIS[c.basis] ?? c.basis}</td><td>{c.is_estimate ? t("import_files.estimate") : c.capitalize ? t("import_files.capitalised") : t("import_files.expensed")}</td><td className="text-right tabular-nums">{fmt(c.amount)}</td>
              <td className="text-right">{editable && <Button variant="ghost" type="button" aria-label={t("import_files.remove", { type_label: c.type_label })} onClick={() => removeCost.mutate(c.id)}><Trash2 className="w-3 h-3" /></Button>}</td></tr>)}
          </tbody>
        </Table>
        {editable && (
          <div className="grid grid-cols-1 sm:flex sm:flex-wrap sm:items-end gap-2" data-testid="import-cost-form">
            <div className="space-y-1"><Label className="block text-xs" htmlFor="imp-cost-type">{t("import_files.cost_type_2")}</Label>
              <select id="imp-cost-type" className="min-w-0 max-w-full h-8 px-2 rounded-md border border-input bg-background text-xs w-full sm:w-auto" value={cost.type} onChange={(e) => setCost((c) => ({ ...c, type: e.target.value }))}>
                <option value="">{t("shared.select")}</option>{(types.data ?? []).filter((t: any) => t.is_active).map((t: any) => <option key={t.id} value={t.id}>{t.label}</option>)}</select></div>
            <div className="space-y-1"><Label className="block text-xs" htmlFor="imp-cost-amount">{t("import_files.amount_excl_vat_2", { base })}</Label>
              <Input id="imp-cost-amount" inputMode="decimal" className="h-8 text-xs w-full sm:w-32 text-right" value={cost.amount} onChange={(e) => setCost((c) => ({ ...c, amount: e.target.value }))} /></div>
            <div className="space-y-1"><Label className="block text-xs" htmlFor="imp-cost-basis">{t("import_files.allocation_basis")}</Label>
              <select id="imp-cost-basis" className="min-w-0 max-w-full h-8 px-2 rounded-md border border-input bg-background text-xs w-full sm:w-auto" value={cost.basis} onChange={(e) => setCost((c) => ({ ...c, basis: e.target.value }))}>
                <option value="">{t("import_files.default_for_the_type")}</option>{Object.entries(BASIS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
            <div className="space-y-1 flex-1 min-w-[160px]"><Label className="block text-xs" htmlFor="imp-cost-desc">{t("import_files.description_invoice")}</Label>
              <Input id="imp-cost-desc" className="h-8 text-xs" value={cost.description} onChange={(e) => setCost((c) => ({ ...c, description: e.target.value }))} /></div>
            <Button size="sm" className="h-8 text-xs" data-testid="import-cost-add" disabled={!cost.type || !(Number(cost.amount.replace(",", ".")) > 0) || addCost.isPending}
              onClick={() => addCost.mutate({ cost_type_id: cost.type, amount: Number(cost.amount.replace(",", ".")), description: cost.description || null, allocation_basis: cost.basis || null },
                { onSuccess: () => setCost({ type: "", amount: "", description: "", basis: "" }) })}>{t("import_files.add_cost")}</Button>
          </div>
        )}
      </section>

      <section className="space-y-2 text-xs" data-testid="import-customs">
        <p className="font-medium">{t("import_files.customs_classification")}</p>
        <div className="grid grid-cols-1 sm:flex sm:flex-wrap sm:items-end gap-3">
          <div className="space-y-1"><Label className="block text-xs" htmlFor="imp-file-dest">{t("import_files.customs_clearance_country")}</Label>
            <Input key={file.destination_country ?? ""} id="imp-file-dest" maxLength={2} className="h-11 sm:h-8 text-base sm:text-xs w-full sm:w-24 uppercase" disabled={!editable} defaultValue={file.destination_country ?? ""}
              onBlur={(e) => { const v = e.target.value.trim().toUpperCase(); if (v !== (file.destination_country ?? "") && (v === "" || /^[A-Z]{2}$/.test(v))) setCustoms.mutate({ destination_country: v || null }); }} /></div>
          <div className="space-y-1"><Label className="block text-xs" htmlFor="imp-file-tec">{t("import_files.cet_category_file")}</Label>
            <select id="imp-file-tec" className="h-11 sm:h-8 w-full sm:w-auto px-2 rounded-md border border-input bg-background text-base sm:text-xs" disabled={!editable || setCustoms.isPending}
              value={file.tec_category == null ? "" : String(Number(file.tec_category))} onChange={(e) => setCustoms.mutate({ tec_category: e.target.value === "" ? null : Number(e.target.value) })}>
              <option value="">{t("import_files.to_be_selected")}</option>{[...new Set([...TEC, ...(file.tec_category == null ? [] : [Number(file.tec_category)])])].map((t) => <option key={t} value={t}>{t} %</option>)}
            </select></div>
          {editable && tec.proposed != null && (file.tec_category == null || Number(file.tec_category) !== tec.proposed) && (
            <Button size="sm" variant="outline" className="h-11 sm:h-8 text-xs" data-testid="import-tec-apply" disabled={setCustoms.isPending}
              onClick={() => setCustoms.mutate({ tec_category: tec.proposed })}>{t("import_files.apply_pct_items", { proposed: tec.proposed })}</Button>)}
        </div>
        {shares.isError && <p role="alert" className="text-destructive">{t("import_files.item_categories_could_not_read", { message: (shares.error as Error).message })}</p>}
        {(tec.mixed || tec.unclassifiedLines > 0) && <p className="text-muted-foreground" data-testid="import-tec-shares">
          {t("import_files.items_in_the_file", { list: (shares.data ?? []).map((r) => t("import_files.for", { value: r.tec_category == null ? t("import_files.unclassified") : `${Number(r.tec_category)} %`, goods_value: fmt(Number(r.goods_value)), base })).join(" ; ") })}
          {tec.mixed && t("import_files.file_has_only_one_category")}</p>}
        {cif > 0 && !classified && <p className="text-muted-foreground">{t("import_files.select_country_cet_category_estimate")}</p>}
      </section>

      {cif > 0 && classified && (
        <section className="space-y-2" data-testid="customs-estimate">
          <p className="text-xs font-medium">{t("import_files.estimated_duties_taxes_cet_category", { destination_country: file.destination_country, tec_category: Number(file.tec_category), cif: fmt(cif), base })}</p>
          <Table aria-label={t("import_files.cost_breakdown")} className="w-full text-xs">
            <tbody>{(estimate.data ?? []).map((e) => <tr key={e.code} className="border-t border-border/50"><td>{e.label}</td><td className="text-right tabular-nums">{e.rate} %</td>
              <td className="text-right tabular-nums">{fmt(e.amount)}</td><td className="pl-2 text-muted-foreground">{e.capitalize ? t("import_files.stock_cost_2") : t("import_files.recoverable_vat_4452")}{e.is_validated ? "" : t("import_files.rate_to_be_confirmed")}</td></tr>)}</tbody>
          </Table>
          {editable && <Button size="sm" variant="outline" className="h-7 text-xs" onClick={addDuties} disabled={addCost.isPending}>{t("import_files.add_estimated_duties_file")}</Button>}
          <p className="text-[11px] text-muted-foreground">{t("import_files.estimate_customs_declaration_forwarders_invoice")}</p>
        </section>
      )}

      {editable && (
        <section className="grid grid-cols-1 sm:flex sm:flex-wrap sm:items-end gap-3 border-t border-border pt-3">
          <div className="space-y-1"><Label className="block text-xs" htmlFor="imp-alloc-date">{t("import_files.allocation_date")}</Label>
            <Input id="imp-alloc-date" type="date" className="h-8 text-xs w-full sm:w-40" value={allocDate} onChange={(e) => setAllocDate(e.target.value)} /></div>
          <Button size="sm" className="h-8 text-xs" data-testid="import-allocate" disabled={allocate.isPending || received.length === 0 || costRows.length === 0}
            onClick={async () => { if ((await appConfirm(t("import_files.allocate_costs_file_file_will", { file_number: file.file_number })))) allocate.mutate(allocDate); }}>
            {allocate.isPending && <Loader2 className="w-3 h-3 mr-1 animate-spin" />}{t("import_files.allocate_costs_stock_cost")}</Button>
        </section>
      )}

      <ImportCostReports fileId={id} />
      {frozen && (
        <section className="space-y-2" data-testid="import-file-allocations">
          <p className="text-xs font-medium">{t("import_files.allocation", { allocation_date: file.allocation_date })}</p>
          <Table aria-label={t("import_files.import_file_history")} className="w-full text-xs">
            <thead className="text-muted-foreground"><tr><th className="text-left">{t("shared.item")}</th><th className="text-left">{t("import_files.basis")}</th><th className="text-right">{t("import_files.allocated")}</th>
              <th className="text-right">{t("import_files.to_stock")}</th><th className="text-right">{t("import_files.expensed")}</th></tr></thead>
            <tbody>{(allocations.data ?? []).map((a: any) => <tr key={a.id} className="border-t border-border/50"><td>{a.item_name ?? a.item?.name ?? "—"}</td><td>{BASIS[a.basis] ?? a.basis}</td>
              <td className="text-right tabular-nums">{fmt(a.allocated)}</td><td className="text-right tabular-nums">{fmt(a.to_stock)}</td><td className="text-right tabular-nums">{fmt(a.to_expense)}</td></tr>)}</tbody>
          </Table>
        </section>
      )}
        </TabsContent>

        <TabsContent forceMount value="documents" className={pane}>
          <Attachments docType="import_file" docId={file.id} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
