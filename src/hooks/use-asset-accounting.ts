import { useAssetRows } from "@/hooks/use-asset-read";
export { useAssetDepreciationPlan, useAssetReporting, useAssetDepreciationEntries } from "@/hooks/use-asset-read";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { invalidateTreasury } from "@/lib/ledger-refresh";
import { tr } from "@/i18n";
import { withCatalog, catalogError } from "@/lib/catalog-message";
import { formatNumber } from "@/lib/locale-format";
import { supabase } from "@/integrations/supabase/client";
import { useTenantId, fetchTenantId } from "@/hooks/use-tenant";
import { useTenantCurrency } from "@/hooks/use-tenant-currency";
import { apiGet, apiPatch, apiPost, apiPut, isApiEnabled } from "@/api/client";

/* Immobilisations (V75) : amortissements, cessions, catégories et paramètres. Écritures par fonctions. */
const db = supabase as any;
const KEYS = ["assets", "asset-kpis", "assets-register", "depreciation-entries", "depreciation-runs", "asset-disposals", "asset-categories", "asset-settings", "journal-entries", "asset-depreciation-plan", "asset-reporting",
  // V454, V455 : la cession et les dotations touchent le grand livre, la trésorerie et les contrôles de clôture.
  "gl-transactions", "gl-batches", "gl-reconciliation", "gl-close", "bank-transactions", "treasury-accounts", "bank-accounts",
  "asset-depreciation-gaps", "asset-register-accounts", "asset-disposal-cancellations", "asset-cost-adjustments", "asset-sale-sources"];
const invalidate = (qc: ReturnType<typeof useQueryClient>) => { for (const k of KEYS) qc.invalidateQueries({ queryKey: [k] }); invalidateTreasury(qc); };
const rpc = async (name: string, args: Record<string, unknown>) => {
  if (isApiEnabled()) return apiPost<any>(`/api/v1/assets/actions/${name}`, args);
  const { data, error } = await db.rpc(name, args);
  if (error) throw error;
  return data;
};

export function useRunDepreciation() {
  const qc = useQueryClient();
  const currency = useTenantCurrency();
  return useMutation({
    mutationFn: async (period: string) => rpc("run_depreciation", { _period: period.slice(0, 7) }),
    onSuccess: (d: any, period) => {
      invalidate(qc);
      const late = Number(d?.rattrapage ?? 0);
      const values = { period: period.slice(0, 7), assets: d?.immobilisations };
      withCatalog("assets", () => toast.success(!d?.immobilisations ? tr("assets:hooks.depreciation_none", values)
        : d.total == null ? tr("assets:hooks.depreciation_posted", values)
          : tr("assets:hooks.depreciation_posted_total", { ...values, total: formatNumber(Number(d.total), { maximumFractionDigits: 3 }), currency })));
      // V634 : fiches saisies en retard, mois manqués compris dans le total.
      if (late > 0) withCatalog("assets", () => toast.info(tr("assets:hooks.depreciation_catch_up", { amount: formatNumber(late, { maximumFractionDigits: 3 }), currency })));
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

export function useReverseLastDepreciation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (reason: string) => rpc("reverse_last_depreciation", { _reason: reason }),
    onSuccess: (period: any) => { invalidate(qc); withCatalog("assets", () => toast.success(tr("assets:hooks.run_reversed", { period }))); },
    onError: (e: Error) => toast.error(e.message),
  });
}

export function useDisposeAsset() {
  const qc = useQueryClient();
  const currency = useTenantCurrency();
  return useMutation({
    mutationFn: async (v: { asset: string; date: string; type: "sale" | "scrap"; price: number; proceeds: "receivable" | "bank"; notes: string; bankAccount?: string }) =>
      rpc("dispose_asset", { _asset: v.asset, _date: v.date, _type: v.type, _price: v.price, _proceeds: v.proceeds, _notes: v.notes || null,
        _bank_account: v.proceeds === "bank" && v.bankAccount ? v.bankAccount : null }),
    onSuccess: (d: any) => {
      invalidate(qc);
      if (d?.plus_ou_moins_value == null) withCatalog("assets", () => toast.success(tr("assets:hooks.disposal_posted")));
      else {
        const r = Number(d.plus_ou_moins_value);
        const values = { amount: formatNumber(Math.abs(r), { maximumFractionDigits: 3 }), currency };
        withCatalog("assets", () => toast.success(r >= 0 ? tr("assets:hooks.disposal_posted_gain", values) : tr("assets:hooks.disposal_posted_loss", values)));
      }
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

export type AssetSaleSource = { line_id: string; invoice_id: string; invoice_number: string; invoice_date: string; customer_name: string; line_no: number; description: string; sale_price: number; currency: string };

/** Lignes de factures clients comptabilisées qui peuvent porter une cession : la date et le prix viennent de la facture. */
export function useAssetSaleSources(enabled: boolean) {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["asset-sale-sources", tenantId], enabled: enabled && Boolean(tenantId), retry: false,
    queryFn: async (): Promise<AssetSaleSource[]> => {
      if (isApiEnabled()) return apiGet<AssetSaleSource[]>("/api/v1/assets/sale-invoice-sources");
      const { data, error } = await db.rpc("list_asset_sale_invoice_sources");
      if (error) throw error;
      return data ?? [];
    },
  });
}

export function useDisposeAssetFromInvoice() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { asset: string; line: string; notes: string }) =>
      rpc("dispose_asset_from_ar_line", { _asset: v.asset, _line: v.line, _notes: v.notes || null, _expected_tenant: await fetchTenantId() }),
    onSuccess: () => { invalidate(qc); withCatalog("assets", () => toast.success(tr("assets:hooks.disposal_posted"))); },
    onError: (e: Error) => toast.error(e.message),
  });
}

export type AssetCostAdjustment = { id: string; adjustment_date: string; amount: number; depreciation_amount: number; credit_note: { credit_note_number: string } | null };

/** Coût réduit par un avoir fournisseur (V634). */
export function useAssetCostAdjustments(assetId?: string) {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["asset-cost-adjustments", tenantId, assetId], enabled: Boolean(tenantId && assetId), retry: false,
    queryFn: async (): Promise<AssetCostAdjustment[]> => {
      if (isApiEnabled()) return apiGet<AssetCostAdjustment[]>(`/api/v1/assets/${assetId}/cost-adjustments`);
      const { data, error } = await db.from("asset_cost_adjustments")
        .select("id, adjustment_date, amount, depreciation_amount, credit_note:ap_credit_notes(credit_note_number)")
        .eq("tenant_id", tenantId).eq("asset_id", assetId).order("adjustment_date").order("id");
      if (error) throw error;
      return data ?? [];
    },
  });
}

/** Annulation d'une cession (V455) : écriture contre-passée, encaissement repris, fiche remise en service. */
export function useCancelAssetDisposal() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { disposal: string; reason: string }) => rpc("cancel_asset_disposal", { _disposal: v.disposal, _reason: v.reason }),
    onSuccess: (d: any) => { invalidate(qc); withCatalog("assets", () => toast.success(d?.immobilisation ? tr("assets:hooks.disposal_cancelled_asset", { asset: d.immobilisation }) : tr("assets:hooks.disposal_cancelled"))); },
    onError: (e: Error) => toast.error(e.message),
  });
}

export type AssetDepreciationGap = { asset_id: string; asset_code: string; name: string; category: string | null; in_service_date: string | null; control: string };
/** Immobilisations amortissables sans dotation pour le mois (V454), avec le niveau du contrôle de la société. */
export function useAssetDepreciationGaps(period: string) {
  const { data: tenantId } = useTenantId();
  const month = period.slice(0, 7);
  return useQuery({
    queryKey: ["asset-depreciation-gaps", tenantId, month],
    enabled: !!tenantId && /^\d{4}-\d{2}$/.test(month),
    retry: false,
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<AssetDepreciationGap[]>(`/api/v1/assets/depreciation-gaps?period=${month}`);
      const { data, error } = await db.rpc("asset_depreciation_gaps", { _period: month });
      if (error) throw error;
      return (data ?? []) as AssetDepreciationGap[];
    },
  });
}

export type AssetRegisterAccount = { kind: "gross" | "depreciation"; account_id: string; code: string; amount: number };
/** Registre à une date par compte général (V454) : la base de la concordance avec le grand livre. */
export function useAssetRegisterAccounts(asOf?: string) {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["asset-register-accounts", tenantId, asOf ?? "today"],
    enabled: !!tenantId,
    retry: false,
    queryFn: async () => {
      const rows = isApiEnabled()
        ? await apiGet<AssetRegisterAccount[]>(`/api/v1/assets/register-accounts${asOf ? `?asOf=${asOf}` : ""}`)
        : await db.rpc("asset_register_accounts", asOf ? { _as_of: asOf } : {}).then(({ data, error }: any) => { if (error) throw error; return data ?? []; });
      return (rows as AssetRegisterAccount[]).map((r) => ({ ...r, amount: Number(r.amount ?? 0) }));
    },
  });
}

export function useDepreciationRuns() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["depreciation-runs", tenantId],
    enabled: !!tenantId,
    queryFn: async () => {
      const { data, error } = isApiEnabled() ? { data: await apiGet<any[]>("/api/v1/assets/depreciation-runs"), error: null } : await (db as any).from("asset_depreciation_runs_read_view").select("*").eq("tenant_id", tenantId).order("period", { ascending: false }).limit(24);
      if (error) throw error;
      return (data ?? []) as { id: string; period: string; assets_count: number; total: number | null; status: string; reversal_reason: string | null; journal_entry_id: string | null }[];
    },
  });
}

export type AssetCategory = { id: string; name: string; depreciation_method: string; useful_life_years: number | null;
  gl_asset_account_id: string | null; gl_depreciation_account_id: string | null; gl_expense_account_id: string | null };


export function useSaveAssetCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: Omit<AssetCategory, "id"> & { id?: string }) => {
      if (isApiEnabled()) { const { id, ...row } = v; await (id ? apiPatch(`/api/v1/assets/categories/${id}`, row) : apiPost("/api/v1/assets/categories", row)); return; }
      const tenantId = await fetchTenantId();
      const { id, ...row } = v;
      const q = id ? db.from("asset_categories").update(row).eq("id", id) : db.from("asset_categories").insert({ ...row, tenant_id: tenantId });
      const { data, error } = await q.select("id");
      if (error) throw error;
      if (!data?.length) throw await catalogError("assets", () => tr("assets:hooks.settings_right_required"));
    },
    onSuccess: (_d, v) => { invalidate(qc); withCatalog("assets", () => toast.success(v.id ? tr("assets:hooks.category_updated") : tr("assets:hooks.category_created"))); },
    onError: (e: Error) => toast.error(e.message),
  });
}

export type DepreciationCloseControl = "off" | "info" | "warning" | "block";
export type AssetSettings = { declining_coef_short: number; declining_coef_mid: number; declining_coef_long: number; first_month_prorata: boolean;
  depreciation_close_control: DepreciationCloseControl; reserve_gl_accounts: boolean };
const SETTINGS_DEFAULTS: AssetSettings = { declining_coef_short: 1.5, declining_coef_mid: 2, declining_coef_long: 2.5, first_month_prorata: true,
  depreciation_close_control: "warning", reserve_gl_accounts: false };
export function useAssetSettings() {
  const tenant = useTenantId();
  const tenantId = tenant.data;
  const query = useQuery({
    queryKey: ["asset-settings", tenantId, isApiEnabled() ? "api" : "supabase"],
    enabled: !!tenantId,
    retry: false,
    queryFn: async ({ signal }) => {
      const { data, error } = isApiEnabled() ? { data: await apiGet<AssetSettings | null>("/api/v1/assets/settings", { signal }), error: null } : await db.from("asset_settings").select("declining_coef_short, declining_coef_mid, declining_coef_long, first_month_prorata, depreciation_close_control, reserve_gl_accounts").eq("tenant_id", tenantId).maybeSingle().abortSignal(signal).retry(false);
      if (error) throw error;
      return { ...SETTINGS_DEFAULTS, ...(data ?? {}) } as AssetSettings;
    },
  });
  return { ...query, isLoading: (!tenantId && !tenant.isError) || query.isLoading,
    isError: Boolean(tenant.isError || query.isError), error: tenant.error ?? query.error,
    refetch: () => !tenantId || tenant.isError ? tenant.refetch() : query.refetch() };
}
export function useSaveAssetSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: AssetSettings) => {
      const fields: AssetSettings = { declining_coef_short: v.declining_coef_short, declining_coef_mid: v.declining_coef_mid,
        declining_coef_long: v.declining_coef_long, first_month_prorata: v.first_month_prorata,
        depreciation_close_control: v.depreciation_close_control, reserve_gl_accounts: v.reserve_gl_accounts };
      if (isApiEnabled()) { await apiPut("/api/v1/assets/settings", fields); return; }
      const tenantId = await fetchTenantId();
      const { data, error } = await db.from("asset_settings").upsert({ tenant_id: tenantId, ...fields, updated_at: new Date().toISOString() }, { onConflict: "tenant_id" }).select("tenant_id");
      if (error) throw error;
      if (!data?.length) throw await catalogError("assets", () => tr("assets:hooks.settings_right_required"));
    },
    onSuccess: () => { invalidate(qc); withCatalog("assets", () => toast.success(tr("assets:hooks.settings_saved"))); },
    onError: (e: Error) => toast.error(e.message),
  });
}

export function useAssetCategoriesV75() {
  return useAssetRows<AssetCategory>({ key: "asset-categories", table: "asset_categories", endpoint: "/api/v1/assets/categories", order: "name" });
}

export function useAssetAccounts() {
  return useAssetRows<{ id: string; code: string; name: string; is_active: boolean; is_header: boolean }>({ key: "asset-gl-accounts", table: "gl_accounts", endpoint: "/api/v1/gl/accounts",
    select: "id, code, name, is_active, is_header", order: "code" });
}
