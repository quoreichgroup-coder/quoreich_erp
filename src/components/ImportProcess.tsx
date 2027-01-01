import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";
import { formatDateTime, formatNumber } from "@/lib/locale-format";
import { CountrySelect, IncotermSelect } from "@/components/ReferenceSelects";
import { CustomsTariffsPanel, LandedCostTypesPanel } from "@/components/PurchasingReferenceSettings";
import { TrackingSources } from "@/components/AutoTracking";
import { CustomsClassification } from "@/components/CustomsClassification";
import { INVENTORY_QUERY_KEYS } from "@/lib/inventory-cache";
import { appConfirm } from "@/lib/app-dialogs";
import { Table } from "@/components/ui/table";
import { useState } from "react";
import { useBaseCurrency } from "@/hooks/use-exchange-rates";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { apiDelete, apiGet, apiPatch, apiPost, apiPut, isApiEnabled } from "@/api/client";
import { useTenantId } from "@/hooks/use-tenant";
import { useMyAccess } from "@/hooks/use-my-access";
import { useWarehouses } from "@/hooks/use-inventory-data";

/*
 * Processus d'importation sans fichier Excel (V132 ; procédure Sage 300 « commandes internationales » automatisée,
 * idées reprises de Dynamics 365 Landed cost, SAP transfert en deux temps, NetSuite Inbound Shipment) :
 * frais estimés par règles puis réels, commande de transport depuis le dossier, expédition (consolidation → transit) et
 * arrivée (transit → dépôt) en un clic, stock consolidé ou en transit, paramètres (numéro d'expédition, dépôts, règles).
 */
const db = supabase as any;
const P = "/api/v1/procurement";
const fmt = (n: number) => formatNumber(Number(n || 0));
const today = () => new Date().toISOString().slice(0, 10);
const PICK = "h-11 w-full min-w-0 max-w-full rounded-md border border-input bg-background px-2 text-base sm:h-8 sm:w-auto sm:max-w-[16rem] sm:text-xs";
const MODES = ["sea", "air", "road", "rail", "multimodal"] as const;
const PRESETS: [string, string][] = lazyValue(() => [["IMP-{YYYY}-{SEQ4}", "IMP-2026-0012"], ["{YYYY}-{FWD}-{MODE}-{SEQ3}", tr("procurement:import_process.2026_bol_mer_012_sage")]]);

async function check<T>(p: PromiseLike<{ data: T; error: unknown }>): Promise<T> {
  const { data, error } = await p;
  if (error) throw error;
  return data;
}

function useInvalidate() {
  const qc = useQueryClient();
  return () => { for (const k of [...INVENTORY_QUERY_KEYS, "import-files", "import-file-costs", "cost-comparison", "import-transfers", "consolidation-stock", "items", "purchase-orders", "import-settings", "landed-cost-rules", "shipment-timeline", "import-cost-report", "goods-receipts"]) qc.invalidateQueries({ queryKey: [k] }); };
}

function useRun<I>(run: (i: I) => Promise<unknown>, success: (r: any) => string) {
  const invalidate = useInvalidate();
  return useMutation({ mutationFn: run, onSuccess: (r) => { invalidate(); toast.success(success(r)); }, onError: (e: Error) => toast.error(e.message) });
}

/** Actions du processus dans le détail d'un dossier. */
export function ImportFileProcess({ file, suppliers, editable }: { file: any; suppliers: any[]; editable: boolean }) {
  const { t } = useTranslation("procurement");
  const base = useBaseCurrency();
  const id = file.id as string;
  const { data: warehouses = [] } = useWarehouses();
  const setWarehouse = useRun(async (patch: Record<string, string | null>) => isApiEnabled() ? apiPatch(`${P}/import-files/${id}`, patch)
    : check(db.from("import_files").update(patch).eq("id", id).select("id")), () => t("import_process.file_warehouses_saved"));
  const estimate = useRun(async () => isApiEnabled() ? apiPost(`${P}/import-files/${id}/estimate`, {}) : check(db.rpc("apply_landed_cost_rules", { _file: id })),
    (n) => t("import_process.cost_estimated_companys_rules", { count: n }));
  const transportPo = useRun(async () => isApiEnabled() ? apiPost(`${P}/import-files/${id}/transport-po`, {}) : check(db.rpc("create_transport_po", { _file: id })),
    () => t("import_process.transport_order_created_draft_linked"));
  const receive = useRun(async () => isApiEnabled() ? apiPost(`${P}/import-files/${id}/receive`, { date })
    : check(db.rpc("receive_import_file", { _file: id, _date: date })), (r) => t("import_process.receipt_validated_file", { count: r.receipts }));
  const [date, setDate] = useState(today());
  const transfer = useRun(async (stage: "ship" | "deliver") => isApiEnabled() ? apiPost(`${P}/import-files/${id}/transit`, { stage, date })
    : check(db.rpc("import_file_transit_transfer", { _file: id, _stage: stage, _date: date })),
    (r) => t("import_process.transfer_completed_item", { count: r.lines, value: fmt(r.value), base }));
  const wh = (kind: string[]) => (warehouses as any[]).filter((w) => kind.includes(w.kind ?? "standard") && w.status !== "inactive");
  const select = (label: string, field: string, kinds: string[]) => (
    <div className="grid min-w-0 gap-1"><Label className="text-xs" htmlFor={`imp-${field}`}>{label}</Label>
      <select id={`imp-${field}`} className="min-w-0 max-w-full h-8 px-2 rounded-md border border-input bg-background text-xs w-full sm:w-auto" value={file[field] ?? ""} disabled={!editable || setWarehouse.isPending}
        onChange={(e) => setWarehouse.mutate({ [field]: e.target.value || null })}>
        <option value="">—</option>{wh(kinds).map((w) => <option key={w.id} value={w.id}>{w.code} · {w.name}</option>)}</select></div>
  );
  return (
    <section className="space-y-3 border-t border-border pt-4" data-testid="import-process">
      <p className="text-xs font-medium">{t("import_process.import_process")}</p>
      <div className="grid grid-cols-1 sm:flex sm:flex-wrap sm:items-end gap-3" data-testid="import-transport-terms">
        <div className="grid min-w-0 gap-1"><Label className="text-xs" htmlFor="imp-file-forwarder">{t("import_files.forwarder")}</Label>
          <select id="imp-file-forwarder" className={PICK} value={file.forwarder_id ?? ""} disabled={!editable || setWarehouse.isPending} onChange={(e) => setWarehouse.mutate({ forwarder_id: e.target.value || null })}>
            <option value="">—</option>{suppliers.filter((s) => s.id === file.forwarder_id || (s.status !== "inactive" && s.id !== file.supplier_id)).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>
        <div className="grid min-w-0 gap-1"><Label className="text-xs" htmlFor="imp-file-mode">{t("import_files.transport")}</Label>
          <select id="imp-file-mode" className={PICK} value={file.transport_mode ?? ""} disabled={!editable || setWarehouse.isPending} onChange={(e) => setWarehouse.mutate({ transport_mode: e.target.value || null })}>
            <option value="">—</option>{MODES.map((m) => <option key={m} value={m}>{t(m === "multimodal" ? "import_files.multimodal" : `shared.${m}`)}</option>)}</select></div>
        <div className="grid min-w-0 gap-1"><Label className="text-xs" htmlFor="imp-file-incoterm">{t("shared.incoterm")}</Label>
          <IncotermSelect id="imp-file-incoterm" className={PICK} value={file.incoterm ?? ""} disabled={!editable || setWarehouse.isPending} onChange={(v) => setWarehouse.mutate({ incoterm: v || null })} /></div>
      </div>
      <div className="grid grid-cols-1 sm:flex sm:flex-wrap sm:items-end gap-3">
        {select(t("import_process.consolidation_warehouse"), "consolidation_warehouse_id", ["consolidation"])}
        {select(t("import_process.transit_warehouse"), "transit_warehouse_id", ["transit"])}
        {select(t("import_process.destination_warehouse"), "destination_warehouse_id", ["standard"])}
      </div>
      {editable && (
        <div className="grid grid-cols-1 sm:flex sm:flex-wrap sm:items-end gap-2">
          <Button size="sm" variant="outline" className="h-8 text-xs" disabled={estimate.isPending} onClick={() => estimate.mutate(undefined)} data-testid="import-estimate">{t("import_process.apply_estimated_costs")}</Button>
          <Button size="sm" variant="outline" className="h-8 text-xs" disabled={transportPo.isPending || !file.forwarder_id} title={file.forwarder_id ? "" : t("import_process.select_the_forwarder_first")}
            onClick={() => transportPo.mutate(undefined)} data-testid="import-transport-po">{t("import_process.create_transport_order")}</Button>
          <div className="space-y-1"><Label className="text-xs" htmlFor="imp-transit-date">{t("import_process.transfer_date")}</Label>
            <Input id="imp-transit-date" type="date" className="h-8 text-xs w-full sm:w-36" value={date} onChange={(e) => setDate(e.target.value)} /></div>
          <Button size="sm" variant="outline" className="h-8 text-xs" disabled={receive.isPending} onClick={() => receive.mutate(undefined)} data-testid="import-receive"
            title={t("import_process.one_validated_receipt_per_order")}>
            {t("import_process.receive_the_whole_file")}</Button>
          <Button size="sm" className="h-8 text-xs" disabled={transfer.isPending} onClick={() => transfer.mutate("ship")} data-testid="import-ship">
            {transfer.isPending && <Loader2 className="w-3 h-3 mr-1 animate-spin" />}{t("import_process.ship_consolidation_to_transit")}</Button>
          <Button size="sm" className="h-8 text-xs" disabled={transfer.isPending} onClick={() => transfer.mutate("deliver")} data-testid="import-deliver">{t("import_process.arrival_warehouse_transit_destination")}</Button>
        </div>
      )}
    </section>
  );
}

/** Frais estimés face aux réels, puis coût de revient par article une fois les frais répartis. */
export function ImportCostReports({ fileId: id }: { fileId: string }) {
  const { t } = useTranslation("procurement");
  const comparison = useQuery({
    queryKey: ["cost-comparison", id],
    queryFn: async (): Promise<any[]> => isApiEnabled() ? apiGet<any[]>(`${P}/import-files/${id}/cost-comparison`)
      : check<any[]>(db.from("import_file_cost_comparison").select("*").eq("import_file_id", id)),
  });
  const report = useQuery({
    queryKey: ["import-cost-report", id],
    queryFn: async (): Promise<any[]> => isApiEnabled() ? apiGet<any[]>(`${P}/import-files/${id}/cost-report`)
      : check<any[]>(db.from("import_file_cost_report").select("*").eq("import_file_id", id).order("item_code")),
  });
  return <>
      {(comparison.data ?? []).length > 0 && (
        <Table aria-label={t("import_process.comparison_estimated_actual_costs")} className="w-full text-xs" data-testid="import-cost-comparison">
          <thead className="text-muted-foreground"><tr><th className="text-left">{t("import_process.cost")}</th><th className="text-right">{t("shared.estimated")}</th><th className="text-right">{t("shared.actual")}</th><th className="text-right">{t("shared.variance")}</th></tr></thead>
          <tbody>{(comparison.data ?? []).map((c) => (
            <tr key={c.cost_type_id} className="border-t border-border/50"><td>{c.label}</td><td className="text-right tabular-nums">{fmt(c.estimated)}</td>
              <td className="text-right tabular-nums">{fmt(c.actual)}</td><td className={`text-right tabular-nums ${Number(c.variance) > 0 ? "text-destructive" : ""}`}>{fmt(c.variance)}</td></tr>))}</tbody>
        </Table>
      )}
      {(report.data ?? []).length > 0 && (
        <Table aria-label={t("import_process.landed_cost_per_item")} className="w-full text-xs" data-testid="import-cost-report">
          <caption className="text-left font-medium pb-1">{t("import_process.landed_cost_per_item")}</caption>
          <thead className="text-muted-foreground"><tr><th className="text-left">{t("shared.item")}</th><th className="text-right">{t("shared.quantity")}</th><th className="text-right">{t("import_process.purchase_value")}</th>
            <th className="text-right">{t("shared.costs_allocated")}</th><th className="text-right">{t("import_process.landed_unit_cost")}</th></tr></thead>
          <tbody>{(report.data ?? []).map((c) => (
            <tr key={`${c.item_id}-${c.item_name}`} className="border-t border-border/50"><td>{c.item_code ? `${c.item_code} — ` : ""}{c.item_name}</td>
              <td className="text-right tabular-nums">{fmt(c.quantity)}</td><td className="text-right tabular-nums">{fmt(c.purchase_value)}</td>
              <td className="text-right tabular-nums">{fmt(c.landed_costs)}</td><td className="text-right tabular-nums">{fmt(c.unit_landed_cost)}</td></tr>))}</tbody>
        </Table>
      )}
  </>;
}

/** Transferts du dossier : consolidation, transit, dépôt de destination. */
export function ImportTransfers({ fileId: id }: { fileId: string }) {
  const { t } = useTranslation("procurement");
  const transfers = useQuery({
    queryKey: ["import-transfers", id],
    queryFn: async (): Promise<any[]> => isApiEnabled() ? apiGet<any[]>(`${P}/import-files/${id}/transfers`)
      : check<any[]>(db.from("import_file_transfers").select("*, item:items(name)").eq("import_file_id", id).order("created_at")),
  });
  return <>
      {(transfers.data ?? []).length > 0 && (
        <Table aria-label={t("import_process.file_transfers")} className="w-full text-xs" data-testid="import-transfers">
          <thead className="text-muted-foreground"><tr><th className="text-left">{t("shared.date")}</th><th className="text-left">{t("shared.step")}</th><th className="text-left">{t("shared.item")}</th><th className="text-right">{t("shared.quantity")}</th><th className="text-right">{t("shared.value")}</th></tr></thead>
          <tbody>{(transfers.data ?? []).map((t) => (
            <tr key={t.id} className="border-t border-border/50"><td>{t.transfer_date}</td><td>{t.stage === "ship" ? tr("procurement:import_process.shipment") : tr("procurement:import_process.arrival")}</td><td>{t.item_name ?? t.item?.name}</td>
              <td className="text-right tabular-nums">{fmt(t.quantity)}</td><td className="text-right tabular-nums">{fmt(Number(t.quantity) * Number(t.unit_cost))}</td></tr>))}</tbody>
        </Table>
      )}
  </>;
}

/** Stock acheté encore en consolidation ou en transit (381). */
export function ConsolidationStock() {
  const { t } = useTranslation("procurement");
  const base = useBaseCurrency();
  const { data: tenantId } = useTenantId();
  const q = useQuery({
    queryKey: ["consolidation-stock", tenantId],
    enabled: Boolean(tenantId),
    queryFn: async (): Promise<any[]> => isApiEnabled() ? apiGet<any[]>(`${P}/consolidation-stock`) : check<any[]>(db.from("consolidation_stock").select("*")),
  });
  const rows = q.data ?? [];
  if (rows.length === 0) return null;
  return (
    <div className="bg-card border border-border rounded-lg p-3 text-xs space-y-1" data-testid="consolidation-stock">
      <p className="font-medium">{t("import_process.goods_consolidation_transit_account_381")}</p>
      <Table aria-label={t("import_process.stock_consolidation_transit")} className="w-full"><tbody>{rows.map((r) => (
        <tr key={`${r.warehouse_id}-${r.item_id}`} className="border-t border-border/50"><td className="py-1">{r.warehouse_code} · {r.kind === "consolidation" ? "consolidation" : "transit"}</td>
          <td>{r.item_code} — {r.item_name}</td><td className="text-right tabular-nums">{fmt(r.quantity_on_hand)}</td><td className="text-right tabular-nums">{fmt(r.value)} {base}</td></tr>))}</tbody></Table>
    </div>
  );
}

const PROVIDERS: [string, string][] = lazyValue(() => [["dcsa", tr("procurement:import_process.dcsa_format_compatible_carrier_platform")], ["terminal49", "Terminal49"], ["vizion", "Vizion"],
  ["shipsgo", "ShipsGo"], ["searates", "SeaRates"]]);

/** Suivi automatique par un prestataire (V134) : adresse de réception propre à la société, clé API en écriture seule. */
function TrackingConnection({ canSettings }: { canSettings: boolean }) {
  const { t } = useTranslation("procurement");
  const { data: tenantId } = useTenantId();
  const invalidate = useQueryClient();
  const conn = useQuery({
    queryKey: ["tracking-connection", tenantId],
    enabled: Boolean(tenantId) && canSettings,
    queryFn: async (): Promise<any> => isApiEnabled() ? apiGet<any>(`${P}/tracking-connection`)
      : (await check<any[]>(db.from("tracking_connections").select("provider, enabled, webhook_token, last_received_at, last_result").limit(1)))[0] ?? null,
  });
  const [provider, setProvider] = useState("");
  const [apiKey, setApiKey] = useState("");
  const save = useMutation({
    mutationFn: async (v: { provider: string; enabled: boolean; api_key: string | null; regenerate?: boolean }) => isApiEnabled()
      ? apiPut(`${P}/tracking-connection`, v)
      : check(db.rpc("set_tracking_connection", { _provider: v.provider, _enabled: v.enabled, _api_key: v.api_key, _regenerate: v.regenerate ?? false })),
    onSuccess: () => { invalidate.invalidateQueries({ queryKey: ["tracking-connection"] }); setApiKey(""); toast.success(t("import_process.tracking_connection_saved")); },
    onError: (e: Error) => toast.error(e.message),
  });
  if (!canSettings) return null;
  const c = conn.data;
  const current = provider || c?.provider || "dcsa";
  const base = isApiEnabled() ? String(import.meta.env.VITE_QERP_API_URL ?? "").replace(/\/$/, "") : String(import.meta.env.VITE_SUPABASE_URL ?? "").replace(/\/$/, "");
  const url = c?.webhook_token ? (isApiEnabled() ? `${base}/api/v1/tracking-webhook/${c.webhook_token}` : `${base}/functions/v1/tracking-webhook?token=${c.webhook_token}`) : null;
  return (
    <details className="space-y-2 border-t border-border pt-2" data-testid="tracking-connection">
      <summary className="font-medium cursor-pointer min-h-11 flex items-center">{t("import_process.automatic_tracking_provider")}</summary>
      <p className="text-muted-foreground">{t("import_process.provider_sends_events_dcsa_format")}</p>
      <div className="grid grid-cols-1 sm:flex sm:flex-wrap sm:items-end gap-2">
        <div className="space-y-1"><Label className="text-xs" htmlFor="trk-provider">{t("import_process.provider")}</Label>
          <select id="trk-provider" className="min-w-0 max-w-full h-8 px-2 rounded-md border border-input bg-background text-xs w-full sm:w-auto" value={current} onChange={(e) => setProvider(e.target.value)}>
            {PROVIDERS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
        <div className="space-y-1"><Label className="text-xs" htmlFor="trk-key">{t("import_process.provider_api_key")}</Label>
          <Input id="trk-key" type="password" autoComplete="off" className="h-8 text-xs w-full sm:w-56" placeholder={c ? t("import_process.unchanged_never_displayed") : t("import_process.optional")} value={apiKey} onChange={(e) => setApiKey(e.target.value)} /></div>
        <label className="min-h-11 flex items-center gap-2"><input type="checkbox" checked={c ? Boolean(c.enabled) : true}
          onChange={(e) => save.mutate({ provider: current, enabled: e.target.checked, api_key: null })} />{t("import_process.enabled")}</label>
        <Button size="sm" variant="outline" className="h-8 text-xs" disabled={save.isPending} data-testid="tracking-connection-save"
          onClick={() => save.mutate({ provider: current, enabled: c ? Boolean(c.enabled) : true, api_key: apiKey || null })}>{t("common:actions.save")}</Button>
        {c && <Button size="sm" variant="ghost" className="h-8 text-xs" onClick={async () => { if ((await appConfirm(t("import_process.change_address_old_one_will")))) save.mutate({ provider: current, enabled: Boolean(c.enabled), api_key: null, regenerate: true }); }}>{t("import_process.new_address")}</Button>}
      </div>
      {url && <p className="break-all" data-testid="tracking-webhook-url">{t("import_process.receiving_address")} <code>{url}</code></p>}
      {c?.last_received_at && <p className="text-muted-foreground">{t("import_process.last_received_added_without_file", { last_received_at: formatDateTime(c.last_received_at, undefined, undefined, true), added: c.last_result?.added ?? 0, unmatched: c.last_result?.unmatched ?? 0, ignored: c.last_result?.ignored ?? 0 })}</p>}
    </details>
  );
}

/** Numéro d'expédition continu : le dernier numéro déjà utilisé (reprise d'un autre logiciel) et le code de chaque mode de transport. */
export function ImportNumbering({ settings, canSettings, pending, onSave }: { settings: any; canSettings: boolean; pending: boolean; onSave: (v: Record<string, unknown>) => void }) {
  const { t } = useTranslation("procurement");
  // Le compteur avance à chaque dossier créé : il n'est envoyé que si l'utilisateur l'a changé, sinon il reculerait.
  const [typed, setTyped] = useState<string | null>(null);
  const current = Number(settings.last_sequence ?? 0);
  const last = typed ?? String(current);
  const [codes, setCodes] = useState<Record<string, string>>(() => Object.fromEntries(MODES.map((m) => [m, settings.mode_codes?.[m] ?? ""])));
  const valid = /^\d{1,9}$/.test(last) && Object.values(codes).every((c) => /^[A-Z0-9]{0,5}$/.test(c));
  const submit = async () => {
    const moved = typed !== null && Number(typed) !== current;
    if (moved && Number(typed) < current && !(await appConfirm(t("import_process.last_sequence_lower", { next: Number(typed) + 1 })))) return;
    onSave({ mode_codes: Object.fromEntries(Object.entries({ ...(settings.mode_codes ?? {}), ...codes }).filter(([, c]) => c)), ...(moved ? { last_sequence: Number(typed) } : {}) });
    setTyped(null);
  };
  return <fieldset className="space-y-2" data-testid="import-numbering"><legend className="font-medium">{t("import_process.mode_codes")}</legend>
    <div className="grid grid-cols-2 items-end gap-3 sm:flex sm:flex-wrap">
      <div className="space-y-1"><Label className="text-xs" htmlFor="imp-last-sequence">{t("import_process.last_sequence")}</Label>
        <Input id="imp-last-sequence" inputMode="numeric" className="h-11 text-base sm:h-8 sm:w-28 sm:text-xs" disabled={!canSettings} title={t("import_process.last_sequence_help")} value={last} onChange={(e) => setTyped(e.target.value)} /></div>
      {MODES.map((m) => { const mode = t(m === "multimodal" ? "import_files.multimodal" : `shared.${m}`); return <div key={m} className="space-y-1"><Label className="text-xs" htmlFor={`imp-code-${m}`}>{t("import_process.mode_code_of", { mode })}</Label>
        <Input id={`imp-code-${m}`} maxLength={5} className="h-11 text-base uppercase sm:h-8 sm:w-20 sm:text-xs" disabled={!canSettings} value={codes[m]} onChange={(e) => setCodes({ ...codes, [m]: e.target.value.toUpperCase() })} /></div>; })}
      {canSettings && <Button size="sm" variant="outline" className="max-md:min-h-11 sm:h-8 sm:text-xs" disabled={!valid || pending}
        onClick={submit}>{t("import_process.save_numbering")}</Button>}
    </div>
    <p className="text-muted-foreground">{t("import_process.last_sequence_help")}</p></fieldset>;
}

/** Paramètres des dossiers : format du numéro d'expédition, dépôts par défaut, transferts automatiques, règles de frais. */
/** Paramètres de l'import : sous Paramètres → « Achats internationaux » (V188), ouverts d'emblée. */
export function ImportSettingsPanel({ embedded = false }: { embedded?: boolean } = {}) {
  const { t } = useTranslation("procurement");
  const base = useBaseCurrency();
  const access = useMyAccess();
  const canSettings = access.data?.permissions.includes("procurement.settings") ?? false;
  const canRules = access.data?.permissions.includes("procurement.import") ?? false;
  const { data: tenantId } = useTenantId();
  const { data: warehouses = [] } = useWarehouses();
  const [openState, setOpen] = useState(false);
  const open = embedded || openState;
  const settings = useQuery({
    queryKey: ["import-settings", tenantId],
    enabled: Boolean(tenantId) && open,
    queryFn: async (): Promise<any> => isApiEnabled() ? apiGet<any>(`${P}/import-settings`)
      : (await check<any[]>(db.from("import_settings").select("*").limit(1)))[0] ?? null,
  });
  const types = useQuery({ queryKey: ["landed-cost-types"], enabled: open,
    queryFn: async (): Promise<any[]> => isApiEnabled() ? apiGet<any[]>(`${P}/landed-cost-types`) : check<any[]>(db.from("landed_cost_types").select("*").order("code")) });
  const rules = useQuery({ queryKey: ["landed-cost-rules", tenantId], enabled: Boolean(tenantId) && open,
    queryFn: async (): Promise<any[]> => isApiEnabled() ? apiGet<any[]>(`${P}/landed-cost-rules`) : check<any[]>(db.from("landed_cost_rules").select("*").order("cost_type_id")) });
  const save = useRun(async (v: Record<string, unknown>) => isApiEnabled() ? apiPut(`${P}/import-settings`, v)
    // Seules les colonnes changées partent : renvoyer la ligne lue ferait reculer le compteur des dossiers.
    : check(db.from("import_settings").upsert({ ...v, tenant_id: tenantId, updated_at: new Date().toISOString() }, { onConflict: "tenant_id" }).select("tenant_id")),
    () => t("import_process.file_settings_saved"));
  const addRule = useRun(async (r: Record<string, unknown>) => isApiEnabled() ? apiPost(`${P}/landed-cost-rules`, r)
    : check(db.from("landed_cost_rules").insert({ ...r, tenant_id: tenantId }).select("id")), () => t("import_process.cost_rule_added"));
  const delRule = useRun(async (rid: string) => isApiEnabled() ? apiDelete(`${P}/landed-cost-rules/${rid}`) : check(db.from("landed_cost_rules").delete().eq("id", rid).select("id")),
    () => t("import_process.rule_removed"));
  const [rule, setRule] = useState({ type: "", mode: "", method: "percent", value: "" });
  const s = settings.data ?? { number_format: "IMP-{YYYY}-{SEQ4}", auto_transit_transfers: false, auto_detect_import: true, uemoa_as_local: false, auto_create_file: true };
  const typeLabel = new Map((types.data ?? []).map((t: any) => [t.id, t.label]));
  return (
    <div className="bg-card border border-border rounded-lg p-3 text-xs space-y-3" data-testid="import-settings">
      {!embedded && <Button variant="ghost" type="button" className="font-medium" onClick={() => setOpen(!open)} aria-expanded={open}>{t("import_process.import_file_settings", { marker: open ? "▾" : "▸" })}</Button>}
      {open && (
        <>
          <fieldset className="space-y-2" data-testid="import-classification">
            <legend className="font-medium">{t("import_process.import_orders")}</legend>
            <div className="grid grid-cols-1 sm:flex sm:flex-wrap sm:items-end gap-3">
              <div className="space-y-1"><Label className="text-xs" htmlFor="imp-home-country">{t("import_process.company_country_iso_code_e")}</Label>
                <CountrySelect id="imp-home-country" className={PICK} disabled={!canSettings || save.isPending} value={s.home_country ?? ""} onChange={(v) => save.mutate({ home_country: v || null })} /></div>
              <label className="min-h-11 flex items-center gap-2"><input type="checkbox" checked={s.auto_detect_import !== false} disabled={!canSettings}
                onChange={(e) => save.mutate({ auto_detect_import: e.target.checked })} />{t("import_process.automatically_classify_order_foreign_supplier")}</label>
              <label className="min-h-11 flex items-center gap-2"><input type="checkbox" checked={Boolean(s.uemoa_as_local)} disabled={!canSettings}
                onChange={(e) => save.mutate({ uemoa_as_local: e.target.checked })} />{t("import_process.treat_supplier_uemoa_zone_as")}</label>
              <label className="min-h-11 flex items-center gap-2"><input type="checkbox" checked={s.auto_create_file !== false} disabled={!canSettings}
                onChange={(e) => save.mutate({ auto_create_file: e.target.checked })} />{t("import_process.open_import_file_when_order")}</label>
              <label className="min-h-11 flex items-center gap-2"><input type="checkbox" checked={s.estimate_follow_incoterm !== false} disabled={!canSettings}
                onChange={(e) => save.mutate({ estimate_follow_incoterm: e.target.checked })} />{t("import_process.estimate_follow_incoterm")}</label>
            </div>
            {!s.home_country && <p className="text-[11px] text-muted-foreground">{t("import_process.without_company_country_only_foreign")}</p>}
          </fieldset>
          <div className="grid grid-cols-1 sm:flex sm:flex-wrap sm:items-end gap-3">
            <div className="space-y-1"><Label className="text-xs" htmlFor="imp-format">{t("import_process.shipment_number")}</Label>
              <select id="imp-format" className="min-w-0 max-w-full h-8 px-2 rounded-md border border-input bg-background text-xs w-full sm:w-auto" value={s.number_format} disabled={!canSettings}
                onChange={(e) => save.mutate({ number_format: e.target.value })}>
                {[...PRESETS, ...(PRESETS.some(([f]) => f === s.number_format) ? [] : [[s.number_format, s.number_format] as [string, string]])].map(([f, l]) => <option key={f} value={f}>{l}</option>)}
              </select></div>
            {(["default_consolidation_warehouse_id", "default_transit_warehouse_id", "default_destination_warehouse_id"] as const).map((f, i) => (
              <div key={f} className="space-y-1"><Label className="text-xs" htmlFor={`imp-${f}`}>{[t("import_process.default_consolidation"), t("import_process.default_transit"), t("import_process.default_destination")][i]}</Label>
                <select id={`imp-${f}`} className="min-w-0 max-w-full h-8 px-2 rounded-md border border-input bg-background text-xs w-full sm:w-auto" value={s[f] ?? ""} disabled={!canSettings}
                  onChange={(e) => save.mutate({ [f]: e.target.value || null })}>
                  <option value="">—</option>{(warehouses as any[]).filter((w) => (w.kind ?? "standard") === ["consolidation", "transit", "standard"][i]).map((w) => <option key={w.id} value={w.id}>{w.code} · {w.name}</option>)}
                </select></div>
            ))}
            <label className="min-h-11 flex items-center gap-2"><input type="checkbox" checked={Boolean(s.auto_transit_transfers)} disabled={!canSettings}
              onChange={(e) => save.mutate({ auto_transit_transfers: e.target.checked })} />{t("import_process.automatic_transfers_departure_delivery_actual")}</label>
          </div>
          {s.number_format !== PRESETS[0][0] && <ImportNumbering key={`${s.last_sequence}|${JSON.stringify(s.mode_codes)}`} settings={s} canSettings={canSettings} pending={save.isPending} onSave={(v) => save.mutate(v)} />}
          <CustomsClassification canEdit={canSettings} />
          <CustomsTariffsPanel />
          <LandedCostTypesPanel />
          <TrackingSources settings={s} canSettings={canSettings} onSave={(v) => save.mutate(v)} />
          <TrackingConnection canSettings={canSettings} />
          <div className="space-y-1">
            <p className="font-medium">{t("import_process.estimated_cost_rules")}</p>
            <Table aria-label={t("import_process.estimated_cost_rules")} className="w-full"><tbody>
              {(rules.data ?? []).length === 0 && <tr><td className="text-muted-foreground py-1">{t("import_process.no_rules_costs_entered_file")}</td></tr>}
              {(rules.data ?? []).map((r: any) => (
                <tr key={r.id} className="border-t border-border/50"><td className="py-1">{typeLabel.get(r.cost_type_id) ?? "?"}</td><td>{r.transport_mode ?? t("import_process.all_modes")}</td>
                  <td>{r.method === "percent" ? t("import_process.pct_of_the_value", { value: r.value }) : `${fmt(r.value)} ${base}`}</td>
                  <td className="text-right">{canRules && <Button variant="ghost" type="button" aria-label={t("import_process.remove_rule")} onClick={() => delRule.mutate(r.id)}><Trash2 className="w-3 h-3" /></Button>}</td></tr>))}
            </tbody></Table>
            {canRules && (
              <div className="grid grid-cols-1 sm:flex sm:flex-wrap sm:items-end gap-2">
                <select aria-label={t("import_process.cost_type_rule")} className="min-w-0 max-w-full h-8 px-2 rounded-md border border-input bg-background text-xs w-full sm:w-auto" value={rule.type} onChange={(e) => setRule((x) => ({ ...x, type: e.target.value }))}>
                  <option value="">{t("import_process.cost_type")}</option>{(types.data ?? []).map((t: any) => <option key={t.id} value={t.id}>{t.label}</option>)}</select>
                <select aria-label={t("import_process.transport_mode_rule")} className="min-w-0 max-w-full h-8 px-2 rounded-md border border-input bg-background text-xs w-full sm:w-auto" value={rule.mode} onChange={(e) => setRule((x) => ({ ...x, mode: e.target.value }))}>
                  <option value="">{t("import_process.all_modes_2")}</option><option value="sea">{t("shared.sea")}</option><option value="air">{t("shared.air")}</option><option value="road">{t("shared.road")}</option><option value="rail">{t("shared.rail")}</option></select>
                <select aria-label={t("import_process.rule_method")} className="min-w-0 max-w-full h-8 px-2 rounded-md border border-input bg-background text-xs w-full sm:w-auto" value={rule.method} onChange={(e) => setRule((x) => ({ ...x, method: e.target.value }))}>
                  <option value="percent">{t("import_process.pct_of_the_value_2")}</option><option value="fixed">{t("import_process.fixed_amount", { base })}</option></select>
                <Input aria-label={t("import_process.rule_value")} inputMode="decimal" className="h-8 text-xs w-full sm:w-24 text-right" value={rule.value} onChange={(e) => setRule((x) => ({ ...x, value: e.target.value }))} />
                <Button size="sm" variant="outline" className="h-8 text-xs" disabled={!rule.type || !(Number(rule.value.replace(",", ".")) > 0)}
                  onClick={() => addRule.mutate({ cost_type_id: rule.type, transport_mode: rule.mode || null, method: rule.method, value: Number(rule.value.replace(",", ".")) },
                    { onSuccess: () => setRule({ type: "", mode: "", method: "percent", value: "" }) })}>{t("import_process.add_rule")}</Button>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
