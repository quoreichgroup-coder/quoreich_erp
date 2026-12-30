import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { fetchTenantId, useTenantId } from "@/hooks/use-tenant";
import { apiGet, apiPost, apiPut, isApiEnabled } from "@/api/client";
import { toRow, type MaintenanceGlRow } from "@/lib/maintenance-gl";
import { tr } from "@/i18n";
import { withCatalog, catalogError } from "@/lib/catalog-message";

/*
 * Contrôles du grand livre (V106) : fonctions SECURITY INVOKER de la base (la RLS limite à la société),
 * paramètres par société (droit « accounting.controls »), examens tracés des anomalies.
 * Pas de nouvelle tentative automatique : une erreur s'affiche et l'utilisateur relance.
 */
const db = supabase as any;

export interface GlFinding {
  check_code: string; severity: "critical" | "warning" | "info"; entry_id: string; piece_number: string | null;
  entry_date: string; amount: number; detail: string; reviewed: boolean; review_comment: string | null;
}
export interface GlIntegrityCheck { check_code: string; label: string; status: "pass" | "warning" | "fail"; issues: number; detail: string }
export interface GlReconciliation { area: string; label: string; subledger: number; ledger: number; difference: number; status: "pass" | "warning" | "pending" | "info"; detail: string }
export interface GlControlSettings {
  large_entry_threshold: number | null; duplicate_window_days: number; backdating_days: number | null;
  subledger_tolerance: number; disabled_checks: string[];
  /** V361 : approbation des écritures manuelles par une autre personne ; seuil vide = toute écriture manuelle. */
  manual_approval: boolean; manual_approval_threshold: number | null;
  /** V364 : anomalie critique bloquante et exceptions à justifier à la clôture du grand livre. */
  close_checklist_blocking: boolean;
}

/** Contrôles désactivables (anomalies, intégrité, concordances) ; libellés : checkLabel. */
export const DISABLEABLE_CHECKS = ["LARGE_ENTRY", "DUPLICATE", "SOD", "BACKDATED", "INACTIVE_ACCOUNT", "UNBALANCED", "PIECE_SEQUENCE", "AUDIT_TRAIL", "CHART", "RECON_AR", "RECON_ADVANCES", "RECON_AP", "RECON_AP_ADVANCES", "RECON_TRE", "RECON_STK", "RECON_FA_GROSS", "RECON_FA_DEPR",
  // V456 : concordances de la paie.
  "RECON_PAY_NET", "RECON_PAY_ADVANCES", "RECON_PAY_SOCIAL", "RECON_PAY_TAX",
  // V471 : concordances des notes de frais.
  "RECON_EXP_PAYABLE", "RECON_EXP_ADVANCES",
  // V635 : en-cours de production.
  "RECON_WIP",
  // V637 et V640 : factures non parvenues, sections obligatoires sur les achats.
  "RECON_GRNI", "MISSING_SECTION"] as const;

export function useGlFindings(from: string, to: string) {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["gl-findings", tenantId, from, to],
    enabled: Boolean(tenantId && from && to),
    retry: false,
    queryFn: async (): Promise<GlFinding[]> => {
      const { data, error } = isApiEnabled() ? { data: await apiGet<any[]>(`/api/v1/gl/controls/findings?from=${from}&to=${to}`), error: null }
        : await db.rpc("gl_control_findings", { _from: from, _to: to });
      if (error) throw error;
      return (data ?? []).map((r: any) => ({ ...r, amount: Number(r.amount) }));
    },
  });
}

export function useGlIntegrity() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["gl-integrity", tenantId],
    enabled: Boolean(tenantId),
    retry: false,
    queryFn: async (): Promise<GlIntegrityCheck[]> => {
      const { data, error } = isApiEnabled() ? { data: await apiGet<any[]>("/api/v1/gl/controls/integrity"), error: null } : await db.rpc("gl_integrity_checks");
      if (error) throw error;
      return (data ?? []).map((r: any) => ({ ...r, issues: Number(r.issues) }));
    },
  });
}

export function useGlReconciliation(asOf: string) {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["gl-reconciliation", tenantId, asOf],
    enabled: Boolean(tenantId && asOf),
    retry: false,
    queryFn: async (): Promise<GlReconciliation[]> => {
      const { data, error } = isApiEnabled() ? { data: await apiGet<any[]>(`/api/v1/gl/controls/reconciliation?asOf=${asOf}`), error: null }
        : await db.rpc("gl_subledger_reconciliation", { _as_of: asOf });
      if (error) throw error;
      return (data ?? []).map((r: any) => ({ ...r, subledger: Number(r.subledger), ledger: Number(r.ledger), difference: Number(r.difference) }));
    },
  });
}

/** Concordance des ordres de maintenance avec le grand livre sur une période (V478). Refusée sans accès à la Maintenance. */
export function useMaintenanceGlReconciliation(from: string, to: string, enabled: boolean) {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["maintenance-gl-reconciliation", tenantId, from, to],
    enabled: Boolean(enabled && tenantId && from && to && from <= to),
    retry: false,
    queryFn: async (): Promise<MaintenanceGlRow[]> => {
      const { data, error } = isApiEnabled()
        ? { data: await apiGet<any[]>(`/api/v1/gl/controls/maintenance-reconciliation?from=${from}&to=${to}`), error: null }
        : await db.rpc("maintenance_gl_reconciliation", { _from: from, _to: to });
      if (error) throw error;
      return (data ?? []).map(toRow);
    },
  });
}

/** Ordres de maintenance liés à une écriture (V478). Vide sans accès à la Maintenance : les coûts restent masqués. */
export function useEntryMaintenanceOrders(entryId: string | null | undefined) {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["journal-entry-maintenance-orders", tenantId, entryId],
    enabled: Boolean(tenantId && entryId),
    retry: false,
    queryFn: async (): Promise<{ order_id: string; order_number: string; order_title: string | null; nature: "parts" | "labour" }[]> => {
      const { data, error } = isApiEnabled()
        ? { data: await apiGet<any[]>(`/api/v1/gl/journal-entries/${entryId}/maintenance-orders`), error: null }
        : await db.rpc("journal_entry_maintenance_orders", { _entry: entryId });
      if (error) throw error;
      return data ?? [];
    },
  });
}

/** Écritures et mouvements qui expliquent un écart de trésorerie (V421). « opening » : solde d'ouverture non repris. */
export interface TreasuryGap {
  bank_account_id: string; account_name: string; gl_code: string; kind: "ledger_only" | "treasury_only" | "amount" | "opening";
  entry_date: string | null; piece_number: string | null; description: string | null; source: string | null; ledger_amount: number; treasury_amount: number;
}
export function useTreasuryGaps(asOf: string, enabled: boolean) {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["treasury-gaps", tenantId, asOf],
    enabled: Boolean(tenantId && asOf && enabled),
    retry: false,
    queryFn: async (): Promise<TreasuryGap[]> => {
      const { data, error } = isApiEnabled() ? { data: await apiGet<any[]>(`/api/v1/gl/controls/reconciliation/treasury-gaps?asOf=${asOf}`), error: null }
        : await db.rpc("treasury_reconciliation_gaps", { _as_of: asOf });
      if (error) throw error;
      return (data ?? []).map((r: any) => ({ ...r, ledger_amount: Number(r.ledger_amount), treasury_amount: Number(r.treasury_amount) }));
    },
  });
}

export function useGlControlSettings() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["gl-control-settings", tenantId],
    enabled: Boolean(tenantId),
    queryFn: async (): Promise<GlControlSettings> => {
      const { data, error } = isApiEnabled() ? { data: await apiGet<any>("/api/v1/gl/controls/settings"), error: null }
        : await db.from("gl_control_settings").select("*").eq("tenant_id", tenantId).maybeSingle();
      if (error) throw error;
      return {
        large_entry_threshold: data?.large_entry_threshold == null ? null : Number(data.large_entry_threshold),
        duplicate_window_days: data?.duplicate_window_days ?? 3,
        backdating_days: data?.backdating_days ?? null,
        subledger_tolerance: Number(data?.subledger_tolerance ?? 0),
        disabled_checks: data?.disabled_checks ?? [],
        manual_approval: Boolean(data?.manual_approval),
        manual_approval_threshold: data?.manual_approval_threshold == null ? null : Number(data.manual_approval_threshold),
        close_checklist_blocking: data?.close_checklist_blocking ?? true,
      };
    },
  });
}

function useInvalidateControls() {
  const qc = useQueryClient();
  // Rend la promesse : la mutation (et la fenêtre qui se ferme à son succès) attend la liste à jour. Sans cela, sur une
  // connexion lente, un clic tombait sur une anomalie déjà examinée et l'enregistrement était refusé (doublon).
  return () => Promise.all(["gl-findings", "gl-integrity", "gl-reconciliation", "gl-control-settings"].map((k) => qc.invalidateQueries({ queryKey: [k] })));
}

export function useSaveGlControlSettings() {
  const invalidate = useInvalidateControls();
  return useMutation({
    mutationFn: async (s: GlControlSettings) => {
      const tenant_id = await fetchTenantId();
      if (isApiEnabled()) { await apiPut("/api/v1/gl/controls/settings", s); return; }
      const { data, error } = await db.from("gl_control_settings").upsert({ tenant_id, ...s, updated_at: new Date().toISOString() }, { onConflict: "tenant_id" }).select("tenant_id");
      if (error) throw error;
      if (!data?.length) throw await catalogError("gl", () => tr("gl:messages.controls_right"));
    },
    onSuccess: () => { invalidate(); withCatalog("gl", () => toast.success(tr("gl:messages.controls_saved"))); },
    onError: (e: Error) => toast.error(e.message),
  });
}

export function useReviewFinding() {
  const invalidate = useInvalidateControls();
  return useMutation({
    mutationFn: async ({ check, entryId, comment }: { check: string; entryId: string; comment: string }) => {
      const tenant_id = await fetchTenantId();
      const { error } = isApiEnabled() ? (await apiPost("/api/v1/gl/controls/reviews", { check_code: check, entry_id: entryId, comment }), { error: null })
        : await db.from("gl_control_reviews").insert({ tenant_id, check_code: check, entry_id: entryId, comment });
      if (error) throw /row-level security/i.test(error.message) ? await catalogError("gl", () => tr("gl:messages.review_right")) : new Error(error.message);
    },
    onSuccess: async () => { await invalidate(); withCatalog("gl", () => toast.success(tr("gl:messages.review_saved"))); },
    onError: (e: Error) => toast.error(e.message),
  });
}

export interface GlAuditRow { id: string; created_at: string; action: string; user_name: string | null; details: string | null; piece_number: string | null; entry_id: string | null }

/** Piste d'audit comptable : toutes les pages, plus récent d'abord (lecture seule depuis V106). */
export function useGlAuditTrail(from: string, to: string) {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["gl-audit-trail", tenantId, from, to],
    enabled: Boolean(tenantId),
    retry: false,
    queryFn: async (): Promise<GlAuditRow[]> => {
      const all: GlAuditRow[] = [];
      for (let start = 0; ; start += 1000) {
        if (isApiEnabled()) { all.push(...await apiGet<any[]>(`/api/v1/gl/audit-logs?from=${from}&to=${to}`)); break; }
        // Pas de jointure : la piste garde une référence historique (V121, plus de clé vers journal_entries). Le numéro de
        // pièce vient de l'instantané enregistré avec l'événement (V120), sinon d'une lecture des écritures encore présentes.
        const { data, error } = await db.from("gl_audit_logs")
          .select("id, seq, created_at, action, user_name, details, entry_id, snapshot")
          .eq("tenant_id", tenantId).gte("created_at", `${from}T00:00:00`).lte("created_at", `${to}T23:59:59.999`)
          .order("seq", { ascending: false }).range(start, start + 999);
        if (error) throw error;
        const rows = (data ?? []) as any[];
        const missing = [...new Set(rows.filter((r) => !r.snapshot?.piece_number && r.entry_id).map((r) => r.entry_id as string))];
        const pieces = new Map<string, string | null>();
        for (let i = 0; i < missing.length; i += 200) {
          const { data: je, error: jeErr } = await db.from("journal_entries").select("id, piece_number").in("id", missing.slice(i, i + 200));
          if (jeErr) throw jeErr;
          for (const e of je ?? []) pieces.set(e.id, e.piece_number);
        }
        all.push(...rows.map((r) => ({ ...r, piece_number: r.snapshot?.piece_number ?? pieces.get(r.entry_id) ?? null })));
        if (rows.length < 1000) break;
      }
      return all;
    },
  });
}
