import { lazyValue } from "@/i18n/lazy-value";
import { formatInventoryNumber, inventoryClosePrintSnapshot } from "@/lib/inventory-print";
import { INVENTORY_QUERY_KEYS } from "@/lib/inventory-cache";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { moduleCan, useMyAccess } from "@/hooks/use-my-access";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useTenantId } from "@/hooks/use-tenant";
import { toast } from "sonner";
import { tr } from "@/i18n";
import { useTenantRoleMembers } from "@/hooks/use-role-members";
import type { Tables } from "@/integrations/supabase/types";
import { apiGet, apiPatch, apiPost, apiPut, isApiEnabled } from "@/api/client";
import { invAudit, invRpc } from "@/lib/inventory-api";
import { useInventoryRows } from "@/hooks/use-inventory-read";

type DatabaseInventoryItem = Tables<"items">;
const catalogueDecimals = ["unit_cost", "selling_price", "quantity_on_hand", "average_cost", "reorder_level", "safety_stock", "max_stock"] as const;
export type InventoryItemDecimal = typeof catalogueDecimals[number];
export type InventoryCatalogueItem = DatabaseInventoryItem & {
  category_id?: string | null; unit_id?: string | null; series_id?: string | null; external_id?: string | null;
  account_set_id?: string | null; sales_price_currency?: string | null; procurement_mode?: string; usage_tags?: string[];
  /** V343 : suivi (none / batch / serial) et durée de vie en jours. */
  tracking_mode?: "none" | "batch" | "serial"; shelf_life_days?: number | null;
  /** V344 : créer l'équipement à la réception dans un parc. */
  serial_equipment_on_receipt?: boolean;
  /** V346 : réceptions d'achat en contrôle qualité. */
  receive_into_quality?: boolean;
} & Partial<Record<`${InventoryItemDecimal}_exact`, string | null>>;

const catalogueSelect = ["*", ...catalogueDecimals.map((column) => `${column}_exact:${column}::text`)].join(", ");

/* ============================================================
 * Items
 * ============================================================ */
export function useItems() {
  return useInventoryRows<DatabaseInventoryItem>({ key: "items", table: "items", endpoint: "/api/v1/inventory/items", order: [["code"], ["id"]] });
}

/** The article catalogue must include all records in the active company, including beyond one REST page. */
export function useInventoryItemCatalog() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["items", "inventory-catalog", tenantId, isApiEnabled() ? "api" : "supabase"],
    enabled: Boolean(tenantId),
    retry: false,
    queryFn: async ({ signal }) => {
      if (isApiEnabled()) return (await apiGet<InventoryCatalogueItem[]>("/api/v1/inventory/items", { signal })).sort((a, b) => a.code.localeCompare(b.code, "fr") || a.id.localeCompare(b.id));
      const rows: InventoryCatalogueItem[] = [];
      let cursor: string | undefined;
      for (;;) {
        let query = supabase.from("items").select(catalogueSelect).eq("tenant_id", tenantId!).order("id").limit(500);
        if (cursor) query = query.gt("id", cursor);
        const { data, error } = await query.retry(false).abortSignal(signal);
        if (error) throw error;
        if (!data?.length) break;
        const next = (data[data.length - 1] as unknown as InventoryCatalogueItem).id;
        if (next === cursor) throw new Error(tr("inventory:messages.item_paging_did_not_advance_reload"));
        rows.push(...data as unknown as InventoryCatalogueItem[]);
        cursor = next;
      }
      return rows.sort((a, b) => a.code.localeCompare(b.code, "fr") || a.id.localeCompare(b.id));
    },
  });
}

export function useCreateItem() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      code: string; name: string; category?: string; unit?: string;
      unit_cost?: number; selling_price?: number; reorder_level?: number;
      safety_stock?: number; max_stock?: number; default_warehouse_id?: string;
      valuation_method?: string;
      item_type?: string;
    }) => {
      const { error } = await invRpc("inventory_catalog", { _action: "save_item", _data: input });
      if (error) throw error;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["items"] }); toast.success(tr("inventory:messages.item_created")); },
    onError: (e: Error) => toast.error(e.message),
  });
}

export function useUpdateItem() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...updates }: { id: string; [key: string]: unknown }) => {
      const { error } = await invRpc("inventory_catalog", { _action: "save_item", _data: { ...updates, id } });
      if (error) throw error;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["items"] }); toast.success(tr("inventory:messages.item_updated")); },
    onError: (e: Error) => toast.error(e.message),
  });
}

/* ============================================================
 * Warehouses
 * ============================================================ */
export type InventoryWarehouse = { id: string; code: string; name: string; is_default: boolean; status: string; address: string | null; kind: string; purpose: "stock" | "equipment_custody"; country: string | null;
  /** V342 : dépôt géré par emplacement et sa zone de réception. */
  bin_managed?: boolean; receiving_bin_id?: string | null;
  /** V372 (ST-31) : site du dépôt ; vide = société sans sites. */
  site_id?: string | null };
type WarehouseWrite = Partial<Omit<InventoryWarehouse, "id">>;
export function useWarehouses() {
  return useInventoryRows<InventoryWarehouse>({
    key: "warehouses", table: "warehouses", endpoint: "/api/v1/inventory/warehouses", order: [["code"], ["id"]],
  });
}

const WAREHOUSE_QUERY_KEYS = ["warehouses", "sales-delivery-warehouses", "procurement-warehouses",
  "stock-projection", "replenishment-rule-scope"] as const;

export function useCreateWarehouse() {
  const qc = useQueryClient();
  const { data: tenantId } = useTenantId();
  return useMutation({
    mutationFn: async (input: WarehouseWrite & { code: string; name: string }) => {
      if (!tenantId) throw new Error(tr("inventory:messages.no_company_selected"));
      if (isApiEnabled()) { await apiPost("/api/v1/inventory/warehouses", input); return; }
      const { error } = await supabase.from("warehouses" as never).insert({ ...input, tenant_id: tenantId! } as never);
      if (error) throw error;
    },
    onSuccess: () => {
      for (const key of WAREHOUSE_QUERY_KEYS) qc.invalidateQueries({ queryKey: [key] });
      toast.success(tr("inventory:messages.warehouse_created"));
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

export function useUpdateWarehouse() {
  const qc = useQueryClient();
  const { data: tenantId } = useTenantId();
  return useMutation({
    mutationFn: async ({ id, ...updates }: WarehouseWrite & { id: string }) => {
      if (!tenantId) throw new Error(tr("inventory:messages.no_company_selected"));
      if (isApiEnabled()) { await apiPatch(`/api/v1/inventory/warehouses/${id}`, updates); return; }
      const { data, error } = await (supabase as any).from("warehouses").update(updates).eq("tenant_id", tenantId).eq("id", id).select("id");
      if (error) throw error;
      if (!data?.length) throw new Error(tr("inventory:messages.change_refused_the_stock_movements_right"));
    },
    onSuccess: () => {
      for (const key of WAREHOUSE_QUERY_KEYS) qc.invalidateQueries({ queryKey: [key] });
      toast.success(tr("inventory:messages.warehouse_updated"));
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

export function useItemLocations(itemId?: string) {
  return useInventoryRows<Record<string, unknown>>({
    key: "item-locations", table: "item_locations", endpoint: `/api/v1/inventory/items/${itemId}/locations`,
    select: "*, warehouse:warehouses(code, name)", filters: [["item_id", "eq", itemId]], order: [["id"]], enabled: Boolean(itemId),
  });
}

/* ============================================================
 * Stock movements (live + audit view)
 * ============================================================ */
export type InventoryMovement = Tables<"stock_movements"> & {
  /** V340 : numéro de la pièce de stock (bon de transfert, ajustement), attribué par la base. */
  document_number?: string | null;
  reason?: string | null;
  quantity_exact?: string | null; unit_cost_exact?: string | null; total_value_exact?: string | null;
  item?: Pick<InventoryCatalogueItem, "name" | "code" | "unit"> | null;
  warehouse?: Pick<InventoryWarehouse, "code" | "name"> | null;
  entry?: { piece_number: string } | null;
};

export function useStockMovements(filters?: { from?: string; to?: string; itemId?: string; warehouseId?: string }) {
  const params = new URLSearchParams({ ...Object.fromEntries(Object.entries(filters ?? {}).filter(([, value]) => value)), all: "true" });
  const where: [string, "eq" | "gte" | "lte", string][] = [];
  if (filters?.from) where.push(["movement_date", "gte", filters.from]);
  if (filters?.to) where.push(["movement_date", "lte", filters.to]);
  if (filters?.itemId) where.push(["item_id", "eq", filters.itemId]);
  if (filters?.warehouseId) where.push(["warehouse_id", "eq", filters.warehouseId]);
  return useInventoryRows<InventoryMovement>({ key: "stock-movements", table: "stock_movements", endpoint: `/api/v1/inventory/movements?${params}`,
    select: "*, quantity_exact:quantity::text, unit_cost_exact:unit_cost::text, total_value_exact:total_value::text, "
      + "item:items(name, code, unit), warehouse:warehouses(code, name), entry:journal_entries(piece_number)",
    filters: where, order: [["movement_date", false], ["created_at", false], ["id"]],
  });
}

export function useStockMovementsAudit(filters?: { from?: string; to?: string; itemId?: string }) {
  const where: [string, "eq" | "gte" | "lte", string][] = [];
  if (filters?.from) where.push(["movement_date", "gte", filters.from]);
  if (filters?.to) where.push(["movement_date", "lte", filters.to]);
  if (filters?.itemId) where.push(["item_id", "eq", filters.itemId]);
  return useInventoryRows<Record<string, unknown>>({ key: "stock-movements-audit", table: "stock_movements_audit_view",
    endpoint: `/api/v1/inventory/movements/audit?${new URLSearchParams(Object.fromEntries(Object.entries(filters ?? {}).filter(([, v]) => v)) as Record<string, string>)}`,
    filters: where, order: [["movement_date", false], ["id"]] });
}

/** Tous les mouvements de la société, pages épuisées (pas de troncature à 500 pour les listes et exports). */
export function useAllStockMovements() {
  return useStockMovements();
}

const STOCK_KEYS = [...INVENTORY_QUERY_KEYS, "journal-entries", "gl-batches"];

/**
 * Ajustement de stock motivé (V53, droit inventory.adjust) : les mouvements ne s'écrivent plus
 * directement dans la table ; la base valorise une sortie au coût moyen et passe l'écriture.
 */
export function useCreateStockAdjustment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { item_id: string; warehouse_id: string | null; quantity: number; unit_cost: number; date: string; reason: string; unit_id?: string; reason_id?: string; analytic_values?: string[] }) => {
      const extra = { ...(input.reason_id ? { _reason_id: input.reason_id } : {}), ...(input.analytic_values?.length ? { _analytic_values: input.analytic_values } : {}) };
      // Saisie dans une unité alternative (V348) : la base convertit et fige l'unité saisie sur le mouvement.
      const { error } = input.unit_id
        ? await invRpc("create_stock_adjustment_in_unit", {
          _item_id: input.item_id, _warehouse_id: input.warehouse_id, _quantity: input.quantity, _unit_id: input.unit_id,
          _unit_cost: input.unit_cost, _movement_date: input.date, _reason: input.reason, ...extra,
        })
        : await invRpc("create_stock_adjustment", {
          _item_id: input.item_id, _warehouse_id: input.warehouse_id, _quantity: input.quantity, _unit_cost: input.unit_cost,
          _movement_date: input.date, _reason: input.reason, ...extra,
        });
      if (error) throw error;
    },
    onSuccess: () => {
      for (const k of STOCK_KEYS) qc.invalidateQueries({ queryKey: [k] });
      toast.success(tr("inventory:messages.adjustment_saved"));
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

/** V574 : motif d'ajustement de la société ; sans compte, la variation de stock est utilisée. */
export type AdjustmentReasonInput = { code: string; label: string; direction: "in" | "out" | "both"; account_id: string | null; analytic_value_id: string | null; is_active: boolean };
export type AdjustmentReason = AdjustmentReasonInput & { id: string; account?: { code: string; name: string } | null; section?: { code: string; name: string; axis_id: string } | null };

export function useAdjustmentReasons() {
  return useInventoryRows<AdjustmentReason>({ key: "stock-adjustment-reasons", table: "stock_adjustment_reasons", endpoint: "/api/v1/inventory/adjustment-reasons",
    select: "*, account:gl_accounts(code, name), section:analytic_values(code, name, axis_id)", order: [["code"], ["id"]] });
}

export function useSaveAdjustmentReason() {
  const qc = useQueryClient();
  const { data: tenantId } = useTenantId();
  return useMutation({
    mutationFn: async ({ id, ...reason }: AdjustmentReasonInput & { id?: string }) => {
      if (isApiEnabled()) {
        if (id) await apiPatch(`/api/v1/inventory/adjustment-reasons/${id}`, reason); else await apiPost("/api/v1/inventory/adjustment-reasons", reason);
        return;
      }
      const table = (supabase as any).from("stock_adjustment_reasons");
      const { data, error } = await (id ? table.update(reason).eq("id", id) : table.insert({ ...reason, tenant_id: tenantId })).select("id");
      if (error) throw error;
      if (!data?.length) throw new Error(tr("inventory:reasons.denied"));
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["stock-adjustment-reasons"] }); toast.success(tr("inventory:reasons.saved")); },
    onError: (e: Error) => toast.error(e.message),
  });
}

export function useTransferStock() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { item_id: string; from_wh: string; to_wh: string; qty: number; notes?: string; unit_id?: string }) => {
      const { error } = input.unit_id
        ? await invRpc("transfer_stock_in_unit", {
          _item_id: input.item_id, _from_wh: input.from_wh, _to_wh: input.to_wh, _qty: input.qty, _unit_id: input.unit_id, _notes: input.notes ?? null,
        })
        : await invRpc("transfer_stock", {
          _item_id: input.item_id, _from_wh: input.from_wh, _to_wh: input.to_wh, _qty: input.qty, _notes: input.notes ?? null,
        } as never);
      if (error) throw error;
    },
    onSuccess: () => {
      for (const k of STOCK_KEYS) qc.invalidateQueries({ queryKey: [k] });
      toast.success(tr("inventory:messages.transfer_done"));
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

/* ============================================================
 * Inventory counts
 * ============================================================ */
export function useInventoryCounts() {
  return useInventoryRows<Record<string, unknown>>({ key: "inventory-counts", table: "inventory_counts", endpoint: "/api/v1/inventory/counts",
    select: "*, warehouse:warehouses(code, name)", order: [["count_date", false], ["id"]],
  });
}

export function useInventoryCountLines(countId?: string) {
  return useInventoryRows<Record<string, unknown>>({ key: "inventory-count-lines", table: "inventory_count_lines", endpoint: `/api/v1/inventory/counts/${countId}/lines`,
    select: "*, item:items(code, name, unit), count:inventory_counts!inner(tenant_id)", scopeColumn: "count.tenant_id",
    filters: [["count_id", "eq", countId]], order: [["id"]], enabled: Boolean(countId),
  });
}

export function useCreateInventoryCount() {
  const qc = useQueryClient();
  const { data: tenantId } = useTenantId();
  const { user } = useAuth();
  return useMutation({
    mutationFn: async (input: { count_number: string; warehouse_id?: string; count_date?: string; notes?: string }) => {
      if (isApiEnabled()) { await apiPost("/api/v1/inventory/counts", input); return; }
      const { error } = await supabase.from("inventory_counts" as never).insert({
        ...input, tenant_id: tenantId!, created_by: user?.id, status: "draft",
      } as never);
      if (error) throw error;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["inventory-counts"] }); toast.success(tr("inventory:messages.inventory_count_created")); },
    onError: (e: Error) => toast.error(e.message),
  });
}

export function usePostInventoryCount() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (countId: string) => {
      const { error } = await invRpc("post_inventory_count", { _count_id: countId } as never);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["inventory-counts"] });
      qc.invalidateQueries({ queryKey: ["items"] });
      qc.invalidateQueries({ queryKey: ["stock-movements"] });
      for (const key of INVENTORY_QUERY_KEYS) qc.invalidateQueries({ queryKey: [key] });
      toast.success(tr("inventory:messages.inventory_count_validated"));
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

/* ============================================================
 * Reporting views
 * ============================================================ */
export type StockValuationRow = { tenant_id?: string; item_id: string; code: string; name: string; unit?: string | null; quantity_on_hand: number; average_cost: number; stock_value: number; warehouse_id: string | null; warehouse_code: string | null; warehouse_name: string | null;
  quantity_on_hand_exact?: string | null; average_cost_exact?: string | null; stock_value_exact?: string | null;
};
export function useStockValuation(enabled = true) {
  return useInventoryRows<StockValuationRow>({ key: "stock-valuation", table: "stock_valuation_view", endpoint: "/api/v1/inventory/views/valuation",
    select: "*, quantity_on_hand_exact:quantity_on_hand::text, average_cost_exact:average_cost::text, stock_value_exact:stock_value::text",
    order: [["item_id"], ["warehouse_id"]], enabled });
}

export function useLowStockAlerts() {
  return useInventoryRows<{ item_id: string; code: string; name: string; quantity_on_hand: number; threshold: number; gap: number }>({
    key: "low-stock", table: "low_stock_alerts_view", endpoint: "/api/v1/inventory/views/low-stock", order: [["item_id"]],
  });
}

export function useInventoryKpisView() {
  const tenant = useTenantId();
  return useQuery({ queryKey: ["inventory-kpis-view", tenant.data, isApiEnabled() ? "api" : "supabase"], enabled: Boolean(tenant.data), retry: false,
    queryFn: async ({ signal }) => {
      const { data, error } = isApiEnabled() ? { data: await apiGet<any>("/api/v1/inventory/views/kpis", { signal }), error: null }
        : await (supabase as any).from("inventory_kpis_view").select("*").eq("tenant_id", tenant.data).retry(false).abortSignal(signal).maybeSingle();
      if (error) throw error;
      return data as { active_items: number; low_stock_items: number; out_of_stock_items: number; total_stock_value: number } | null;
    },
  });
}

export type SlowMovingRow = { item_id: string; code: string; name: string; category: string | null; quantity_on_hand: number; unit_cost: number; stock_value: number; last_outbound_date: string | null; movement_class: "Actif" | "Lent" | "Mort" | "Dormant" };
export function useSlowMovingItems() {
  return useInventoryRows<SlowMovingRow>({ key: "inventory-slow-moving", table: "inventory_slow_moving_view", endpoint: "/api/v1/inventory/views/slow-moving", order: [["item_id"]] });
}

export type InventoryVarianceRow = { count_id: string; count_number: string; count_date: string; status: string; warehouse_code: string | null; warehouse_name: string | null; items_checked: number; items_matched: number; items_variance: number; total_value_diff: number };
export function useInventoryVariance() {
  return useInventoryRows<InventoryVarianceRow>({ key: "inventory-variance", table: "inventory_variance_view", endpoint: "/api/v1/inventory/views/variance", order: [["count_date", false], ["count_id"]] });
}

export type InventoryPeriodClose = {
  id: string;
  period: string;
  closed_at: string;
  closed_by: string | null;
  total_value: number;
  total_qty: number;
  items_count: number;
  snapshot: unknown;
};
export function useInventoryPeriodCloses() {
  return useInventoryRows<InventoryPeriodClose>({ key: "inventory-period-closes", table: "inventory_period_closes", endpoint: "/api/v1/inventory/period-closes",
    select: "id, period, closed_at, closed_by, total_value, total_qty, items_count, snapshot", order: [["period", false], ["id"]],
  });
}

export type PagedClosesParams = {
  page: number;          // 1-indexed
  pageSize: number;
  sortKey: "period" | "closed_at";
  sortDir: "asc" | "desc";
  from?: string;         // YYYY-MM-DD
  to?: string;           // YYYY-MM-DD
  periodSearch?: string; // ilike on period
};

export function useInventoryPeriodClosesPaged(p: PagedClosesParams) {
  const { data: tenantId } = useTenantId();
  return useQuery({
    enabled: Boolean(tenantId), retry: false,
    queryKey: ["inventory-period-closes-paged", tenantId, isApiEnabled() ? "api" : "supabase", p],
    queryFn: async ({ signal }) => {
      if (isApiEnabled()) {
        const all = await apiGet<InventoryPeriodClose[]>(`/api/v1/inventory/period-closes?${new URLSearchParams({ sortKey: p.sortKey, sortDir: p.sortDir, ...(p.from ? { from: p.from } : {}), ...(p.to ? { to: p.to } : {}), ...(p.periodSearch?.trim() ? { periodSearch: p.periodSearch.trim() } : {}) })}`, { signal });
        const start = (Math.max(1, p.page) - 1) * p.pageSize;
        return { rows: all.slice(start, start + p.pageSize), count: all.length };
      }
      let q = supabase
        .from("inventory_period_closes" as never)
        .select("id, period, closed_at, closed_by, total_value, total_qty, items_count, snapshot", { count: "exact" })
        .eq("tenant_id", tenantId!).order(p.sortKey, { ascending: p.sortDir === "asc" });
      if (p.from) q = q.gte("closed_at", `${p.from}T00:00:00`);
      if (p.to)   q = q.lte("closed_at", `${p.to}T23:59:59`);
      if (p.periodSearch?.trim()) q = q.ilike("period", `%${p.periodSearch.trim()}%`);
      const start = (Math.max(1, p.page) - 1) * p.pageSize;
      q = q.range(start, start + p.pageSize - 1);
      const { data, error, count } = await q.retry(false).abortSignal(signal);
      if (error) throw error;
      return { rows: (data as unknown as InventoryPeriodClose[]) || [], count: count ?? 0 };
    },
  });
}

export type FetchAllOpts = {
  tenantId?: string;
  chunkSize?: number;
  onProgress?: (loaded: number, total: number) => void;
  signal?: AbortSignal;
};

/**
 * Streams every row matching the server-side filters in chunks (default 500/req).
 * No artificial cap — pull all results. `signal` interrompt aussi la requête en cours : vérifié
 * seulement entre deux pages, un export d'une seule page ne pouvait jamais être annulé.
 */
export async function fetchAllInventoryCloses(
  p: Omit<PagedClosesParams, "page" | "pageSize">,
  opts: FetchAllOpts = {},
): Promise<InventoryPeriodClose[]> {
  if (!opts.tenantId) throw new Error(tr("inventory:messages.no_company_selected_for_this_export"));
  const stopIfAborted = () => { if (opts.signal?.aborted) throw new Error(tr("inventory:messages.export_cancelled")); };
  stopIfAborted();
  const chunkSize = Math.max(100, Math.min(1000, opts.chunkSize ?? 500));
  if (isApiEnabled()) {
    let all: InventoryPeriodClose[];
    try {
      all = await apiGet<InventoryPeriodClose[]>(`/api/v1/inventory/period-closes?${new URLSearchParams({ sortKey: p.sortKey, sortDir: p.sortDir, ...(p.from ? { from: p.from } : {}), ...(p.to ? { to: p.to } : {}), ...(p.periodSearch?.trim() ? { periodSearch: p.periodSearch.trim() } : {}) })}`, { signal: opts.signal });
    } catch (error) { stopIfAborted(); throw error; }
    stopIfAborted();
    opts.onProgress?.(all.length, all.length);
    return all;
  }
  const build = (withCount: boolean) => {
    let q = supabase
      .from("inventory_period_closes" as never)
      .select(
        "id, period, closed_at, closed_by, total_value, total_qty, items_count, snapshot",
        withCount ? { count: "exact" } : undefined,
      )
      .eq("tenant_id", opts.tenantId!)
      .order(p.sortKey, { ascending: p.sortDir === "asc" }).order("id");
    if (p.from) q = q.gte("closed_at", `${p.from}T00:00:00`);
    if (p.to)   q = q.lte("closed_at", `${p.to}T23:59:59`);
    if (p.periodSearch?.trim()) q = q.ilike("period", `%${p.periodSearch.trim()}%`);
    q = q.retry(false);
    if (opts.signal) q = q.abortSignal(opts.signal);
    return q;
  };
  stopIfAborted();
  const first = await build(true).range(0, chunkSize - 1);
  stopIfAborted();
  if (first.error) throw first.error;
  const total = first.count;
  const all: InventoryPeriodClose[] = (first.data as unknown as InventoryPeriodClose[]) ?? [];
  opts.onProgress?.(all.length, total ?? all.length);

  let previousPage = JSON.stringify(first.data);
  while (total == null || all.length < total) {
    stopIfAborted();
    const next = await build(false).range(all.length, all.length + chunkSize - 1);
    stopIfAborted();
    if (next.error) throw next.error;
    const rows = (next.data as unknown as InventoryPeriodClose[]) ?? [];
    if (rows.length === 0) {
      if (typeof total === "number" && all.length < total) throw new Error(tr("inventory:messages.incomplete_history_run_the_export_again"));
      break;
    }
    const page = JSON.stringify(rows);
    if (page === previousPage) throw new Error(tr("inventory:messages.closing_paging_did_not_advance"));
    previousPage = page;
    all.push(...rows);
    opts.onProgress?.(all.length, total ?? all.length);
  }
  return all;
}

/* ============================================================
 * Export audit — CSV/PDF success / aborted / failed
 * ============================================================ */
export type InventoryExportAuditInput = {
  tenantId: string;
  userId: string;
  kind: "csv" | "pdf";
  status: "success" | "aborted" | "failed";
  rowCount: number;
  filters: Record<string, unknown>;
  error?: string | null;
};

export async function logInventoryExportAudit(input: InventoryExportAuditInput): Promise<void> {
  const action =
    input.status === "aborted" ? "export_aborted" :
    input.status === "failed"  ? "export_failed"  :
    input.kind === "csv"       ? "export_csv"     : "export_pdf";
  const payload = {
    kind: input.kind,
    rows: input.rowCount,
    filters: input.filters,
    ...(input.error ? { error: input.error.slice(0, 240) } : {}),
  };
  const comment = `historique-clotures — ${JSON.stringify(payload)}`.slice(0, 500);
  try {
    await invAudit({
      tenant_id: input.tenantId,
      target_user_id: input.userId,
      role: "inventory_controller",
      action,
      performed_by: input.userId,
      comment,
    } as never);
  } catch {
    /* best-effort */
  }
}



export function useCloseInventoryPeriod() {
  const qc = useQueryClient();
  const { data: tenantId } = useTenantId();
  const { user } = useAuth();
  return useMutation({
    mutationFn: async (period: string) => {
      const { data, error } = await invRpc("close_inventory_period", { _period: period } as never);
      if (error) throw error;
      return data as unknown as InventoryPeriodClose | null;
    },
    onMutate: async (period: string) => {
      const toastId = toast.loading(tr("inventory:messages.closing", { period }));
      // Best-effort audit trail: record the launch attempt (RLS-checked).
      if (tenantId && user?.id) {
        await invAudit({
          tenant_id: tenantId,
          target_user_id: user.id,
          role: "inventory_controller",
          action: "period_close_attempt",
          performed_by: user.id,
          comment: period,
        } as never);
      }
      return { toastId, period };
    },
    onSuccess: (row, period, ctx) => {
      qc.invalidateQueries({ queryKey: ["inventory-period-closes"] });
      qc.invalidateQueries({ queryKey: ["inventory-period-closes-paged"] });
      qc.invalidateQueries({ queryKey: ["inventory-period-locks"] });
      qc.invalidateQueries({ queryKey: ["inventory-close-audit"] });
      const msg = row
        ? tr("inventory:messages.closed_detail", { period, n: row.items_count, value: formatInventoryNumber(Number(row.total_value)), currency: inventoryClosePrintSnapshot(row.snapshot).currency ?? tr("inventory:messages.currency_not_frozen") })
        : tr("inventory:messages.closed", { period });
      toast.success(msg, { id: ctx?.toastId });
    },
    onError: async (e: Error, period, ctx) => {
      toast.error(tr("inventory:messages.close_failed", { period, reason: e.message }), { id: ctx?.toastId });
      if (tenantId && user?.id) {
        await invAudit({
          tenant_id: tenantId,
          target_user_id: user.id,
          role: "inventory_controller",
          action: "period_close_failed",
          performed_by: user.id,
          comment: `${period} — ${e.message}`.slice(0, 500),
        } as never);
        qc.invalidateQueries({ queryKey: ["inventory-close-audit"] });
      }
    },
  });
}


/**
 * Périodes de stock clôturées. Les colonnes s'appellent closed_at / closed_by et le module
 * INVENTORY depuis V33 : la lecture précédente (locked_at, module « inventory ») ne renvoyait
 * qu'une erreur.
 */
export type InventoryPeriodLock = { id: string; period: string; module: string; locked_at: string; locked_by: string | null };
export function useInventoryPeriodLocks() {
  return useInventoryRows<InventoryPeriodLock>({ key: "inventory-period-locks", table: "period_locks", endpoint: "/api/v1/inventory/views/period-locks",
    select: "id, period, module, locked_at:closed_at, locked_by:closed_by", filters: [["module", "eq", "INVENTORY"], ["status", "eq", "closed"]], order: [["closed_at", false], ["id"]],
  });
}

export type InventoryCloseAuditRow = { id: string; action: string; performed_by: string | null; comment: string | null; created_at: string };
export function useInventoryCloseAudit() {
  return useInventoryRows<InventoryCloseAuditRow>({ key: "inventory-close-audit", table: "inventory_role_audit",
    endpoint: "/api/v1/inventory/role-audit?actions=period_close,period_close_idempotent,period_close_attempt,period_close_failed&all=true",
    select: "id, action, performed_by, comment, created_at", filters: [["action", "in", ["period_close", "period_close_idempotent", "period_close_attempt", "period_close_failed"]]],
    order: [["created_at", false], ["id"]],
  });
}

export function useValuationByCategory() {
  return useInventoryRows<{ category: string; items_count: number; total_qty: number; fifo_value: number; avg_cost_value: number; variance: number }>({
    key: "inventory-valuation-by-category", table: "inventory_valuation_by_category_view", endpoint: "/api/v1/inventory/views/valuation-by-category", order: [["category"]],
  });
}

export function useInventoryTurnover() {
  return useInventoryRows<{ category: string; inv_value: number; cogs_12m: number; turnover_ratio: number; days_on_hand: number | null }>({
    key: "inventory-turnover", table: "inventory_turnover_view", endpoint: "/api/v1/inventory/views/turnover", order: [["category"]],
  });
}

export function useStockAging() {
  return useInventoryRows<{ age_bucket: string; stock_value: number; qty_remaining: number; items_count: number }>({
    key: "stock-aging", table: "stock_aging_view", endpoint: "/api/v1/inventory/views/aging", order: [["age_bucket"]],
  });
}

/* ============================================================
 * Settings & RBAC
 * ============================================================ */
export function useInventorySettings() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["inventory-settings", tenantId, isApiEnabled() ? "api" : "supabase"],
    enabled: Boolean(tenantId), retry: false,
    queryFn: async ({ signal }) => {
      const { data, error } = isApiEnabled() ? { data: await apiGet<any>("/api/v1/inventory/settings", { signal }), error: null } : await supabase.from("inventory_settings").select("*").eq("tenant_id", tenantId!).retry(false).abortSignal(signal).maybeSingle();
      if (error) throw error;
      return data as unknown as Record<string, unknown> | null;
    },
  });
}

export function useUpdateInventorySettings() {
  const qc = useQueryClient();
  const { data: tenantId } = useTenantId();
  return useMutation({
    mutationFn: async (updates: Record<string, unknown>) => {
      if (isApiEnabled()) { await apiPut("/api/v1/inventory/settings", updates); return; }
      const { error } = await supabase
        .from("inventory_settings" as never)
        .upsert({ tenant_id: tenantId!, ...updates } as never, { onConflict: "tenant_id" });
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["inventory-settings"] });
      qc.invalidateQueries({ queryKey: ["inventory-campaign-preview", tenantId] });
      toast.success(tr("inventory:messages.settings_updated"));
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

async function invData<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await invRpc(name, args);
  if (error) throw error;
  return data as T;
}

/** V570 : valeur du stock et solde du grand livre, compte par compte, à une date. */
export type StockAccountRow = { account_id: string; code: string; name: string; stock_value: number; ledger: number; pending: number; difference: number; other_entries: number; other_amount: number };

export function useStockAccountReconciliation(asOf: string) {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["stock-account-reconciliation", tenantId, isApiEnabled() ? "api" : "supabase", asOf],
    enabled: Boolean(tenantId && asOf), retry: false,
    queryFn: async ({ signal }) => isApiEnabled()
      ? apiGet<StockAccountRow[]>(`/api/v1/inventory/accounting/reconciliation?${new URLSearchParams({ asOf })}`, { signal })
      : await invData<StockAccountRow[]>("stock_account_reconciliation", { _as_of: asOf }),
  });
}

export type StockModePreview = {
  permanent: boolean; date: string; total: number; variation_account: string | null;
  lines: { account_id: string; code: string; name: string; stock_value: number; ledger: number; amount: number }[];
};

/** Aperçu de l'écriture de régularisation : la base calcule, rien n'est enregistré. */
export function useStockModePreview(permanent: boolean, date: string, enabled: boolean) {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["stock-mode-preview", tenantId, isApiEnabled() ? "api" : "supabase", permanent, date],
    enabled: Boolean(enabled && tenantId && date), retry: false, staleTime: 0, gcTime: 0,
    queryFn: async ({ signal }) => isApiEnabled()
      ? (await apiGet<{ preview: StockModePreview }>(`/api/v1/inventory/accounting/mode-preview?${new URLSearchParams({ permanent: String(permanent), date })}`, { signal })).preview
      : await invData<StockModePreview>("preview_stock_accounting_mode", { _permanent: permanent, _date: date }),
  });
}

export function useSetStockAccountingMode() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { permanent: boolean; date: string; reason: string }) =>
      invData("set_stock_accounting_mode", { _permanent: v.permanent, _date: v.date, _reason: v.reason }),
    onSuccess: () => {
      for (const key of ["inventory-settings", "stock-account-reconciliation", "gl-reconciliation"]) void qc.invalidateQueries({ queryKey: [key] });
      toast.success(tr("inventory:settings.mode_done"));
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

// ─── Écritures de clôture du stock (V573) ───

export type StockClosingPreview = {
  period: string; date: string; opening: number; closing: number; variation: number; frozen: number; up_to_date: boolean;
  lines: { account_id: string; code: string; name: string; opening: number; closing: number; variation: string }[];
};
export type StockWritedownRow = {
  item_id: string; code: string; name: string; unit: string | null; quantity: number; book_value: number; unit_value: number | null;
  basis: "manual" | "selling_price" | null; reason: string | null; previous: number; required: number;
};
export type StockWritedownPreview = {
  period: string; date: string; basis: string; required: number; increase: number; decrease: number; up_to_date: boolean; unexplained: number;
  missing_accounts: string[]; lines: StockWritedownRow[];
};

function useClosingPreview<T>(kind: "closing" | "writedown", period: string) {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["stock-closing-entries", tenantId, isApiEnabled() ? "api" : "supabase", kind, period],
    enabled: Boolean(tenantId && period), retry: false,
    queryFn: async ({ signal }) => isApiEnabled()
      ? (await apiGet<{ preview: T }>(`/api/v1/inventory/accounting/${kind}-preview?${new URLSearchParams({ period })}`, { signal })).preview
      : await invData<T>(kind === "closing" ? "preview_stock_closing_entry" : "preview_stock_writedown", { _period: period }),
  });
}
export const useStockClosingPreview = (period: string) => useClosingPreview<StockClosingPreview>("closing", period);
export const useStockWritedownPreview = (period: string) => useClosingPreview<StockWritedownPreview>("writedown", period);

/** Passe l'écriture montrée par l'aperçu ; la base recalcule tout. */
export function usePostStockClosing(action: "post_stock_closing_entry" | "post_stock_writedown") {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (period: string) => invData(action, { _period: period }),
    onSuccess: () => {
      for (const key of ["stock-closing-entries", "stock-account-reconciliation", "gl-reconciliation", "fiscal-close-preview", "journal-entries"]) void qc.invalidateQueries({ queryKey: [key] });
      toast.success(tr("inventory:closing.posted"));
    },
  });
}

export function useSaveRealisableValues() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { rows: { item_id: string; unit_value: string | null }[]; date: string; reason: string }) =>
      invData("save_item_realisable_values", { _rows: v.rows, _date: v.date, _reason: v.reason }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ["stock-closing-entries"] }); toast.success(tr("inventory:closing.values_saved")); },
  });
}

export type InventoryRole = "inventory_clerk" | "inventory_manager" | "inventory_controller";

export const INVENTORY_ROLE_LABELS: Array<{ value: InventoryRole; label: string }> = lazyValue(() => [
  { value: "inventory_clerk",      label: tr("inventory:messages.storekeeper_enters_movements_and_counts") },
  { value: "inventory_manager",    label: tr("inventory:messages.inventory_manager_adjustments_count_validation") },
  { value: "inventory_controller", label: tr("inventory:messages.inventory_controller_supervision_export_audit") },
]);

const INV_ROLES: InventoryRole[] = ["inventory_clerk", "inventory_manager", "inventory_controller"];

export function useMyInventoryRoles() {
  // Droits dits par la base (my_access, V27) ; export et paramètres : droits du catalogue (V59).
  const q = useMyAccess();
  const can = moduleCan(q.data, "inventory");
  const roles = q.data?.roles ?? [];
  const isAdmin = roles.includes("admin");
  const hasRole = (r: string) => isAdmin || roles.includes(r);
  return {
    ...q,
    data: q.data && {
      roles,
      isAdmin,
      canMove:      can("move"),
      canAdjust:    can("adjust"),
      canTransfer:  can("transfer"),
      canCount:     can("count"),
      canPostCount: can("post_count"),
      canClose:     can("close"),
      canExport:    can("export"),
      canSettings:  can("settings"),
      canDeleteItem: can("delete_item"),
    },
  };
}

export function useTenantInventoryRoles() {
  return useTenantRoleMembers("tenant-inventory-roles", INV_ROLES);
}

export function useInventoryRoleAudit() {
  return useInventoryRows<Record<string, unknown>>({ key: "inventory-role-audit", table: "inventory_role_audit",
    endpoint: "/api/v1/inventory/role-audit?all=true", order: [["created_at", false], ["id"]] });
}

export function useAssignInventoryRole() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { target_user: string; role: InventoryRole; action: "assign" | "revoke"; comment?: string }) => {
      const { error } = await invRpc("assign_inventory_role", {
        _target_user: input.target_user, _role: input.role, _action: input.action, _comment: input.comment ?? null,
      } as never);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["tenant-inventory-roles"] });
      qc.invalidateQueries({ queryKey: ["inventory-role-audit"] });
      // Droits de l'utilisateur (my_access, V27) et matrice de /settings : le rôle y est recopié.
      qc.invalidateQueries({ queryKey: ["my-access"] });
      qc.invalidateQueries({ queryKey: ["authorizations"] });
      toast.success(tr("inventory:messages.role_updated"));
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

/* ============================================================
 * Dashboard KPIs (legacy aggregation, kept for compatibility)
 * ============================================================ */
export function useInventoryKpis() {
  const { data: items = [] } = useItems();
  const { data: movements = [] } = useStockMovements();

  const totalSKUs = items.length;
  const totalValue = items.reduce((s, i) => s + Number(i.quantity_on_hand) * Number((i as { average_cost?: number }).average_cost ?? i.unit_cost ?? 0), 0);
  const lowStockItems = items.filter((i) => i.reorder_level && Number(i.quantity_on_hand) <= Number(i.reorder_level));
  const activeItems = items.filter((i) => i.status === "active").length;

  const now = new Date();
  const monthStart = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`;
  const mtdMovements = movements.filter((m) => m.movement_date >= monthStart);
  const inbound = mtdMovements.filter((m) => m.movement_type === "receipt" || m.movement_type === "inbound" || m.movement_type === "transfer_in");
  const outbound = mtdMovements.filter((m) => m.movement_type === "issue" || m.movement_type === "outbound" || m.movement_type === "delivery" || m.movement_type === "transfer_out");

  return { totalSKUs, totalValue, lowStockItems, activeItems, inbound, outbound, items, movements };
}

