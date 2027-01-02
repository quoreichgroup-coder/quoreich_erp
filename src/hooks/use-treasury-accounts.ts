import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { tr } from "@/i18n";
import { withCatalog, catalogError } from "@/lib/catalog-message";
import { supabase } from "@/integrations/supabase/client";
import { useTenantId, fetchTenantId } from "@/hooks/use-tenant";
import type { EntryLinePayload } from "@/lib/treasury-entry";
import type { TreasuryAccount, TreasuryAccountChoice, TreasuryKind, TreasuryPrefixes } from "@/lib/treasury-accounts";
import { invalidateTreasury } from "@/lib/ledger-refresh";
import { apiGet, apiPatch, apiPost, apiPut, isApiEnabled } from "@/api/client";

/*
 * Comptes de trésorerie et mouvements (V70) : comptes écrits sous droit treasury.manage_accounts
 * (RLS), mouvements uniquement par fonctions (règlements, mouvement manuel, virement interne).
 */
const db = supabase as any;

export function useTreasuryAccounts() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["treasury-accounts", tenantId],
    enabled: !!tenantId,
    retry: false,
    queryFn: async () => {
      if (isApiEnabled()) return (await apiGet<any[]>("/api/v1/treasury/accounts")).map((a) => ({ ...a, balance: Number(a.balance ?? 0), opening_balance: Number(a.opening_balance ?? 0) })) as TreasuryAccount[];
      const { data, error } = await db.from("bank_accounts").select("*").eq("tenant_id", tenantId).order("account_type").order("name");
      if (error) throw error;
      return (data ?? []).map((a: any) => ({ ...a, balance: Number(a.balance ?? 0), opening_balance: Number(a.opening_balance ?? 0) })) as TreasuryAccount[];
    },
  });
}

/** Comptes à choisir hors de la Trésorerie : lecture ouverte à qui règle une pièce, sans solde ni numéro de compte. */
export function useTreasuryAccountChoices() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["treasury-accounts", tenantId, "choices"],
    enabled: !!tenantId,
    retry: false,
    queryFn: async (): Promise<TreasuryAccountChoice[]> => {
      if (isApiEnabled()) return apiGet<TreasuryAccountChoice[]>("/api/v1/treasury/accounts/choices");
      const { data, error } = await db.from("bank_accounts").select("id, name, account_type, currency, is_default, is_active").eq("tenant_id", tenantId)
        .order("account_type").order("name").order("id");
      if (error) throw error;
      return data ?? [];
    },
  });
}

export type TreasuryAccountInput = {
  id?: string; name: string; bank_name: string; account_number: string; currency: string; account_type: TreasuryKind;
  gl_account_id: string; opening_balance: number; opening_date: string | null; is_active: boolean;
  min_balance: number | null; max_balance: number | null; overdraft_limit: number | null;
  /** Compte en devise (V517) : valeur de l'ouverture en monnaie de la société ; NULL = au cours du jour. */
  opening_base_amount?: number | null;
};

export function useSaveTreasuryAccount() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: TreasuryAccountInput) => {
      if (isApiEnabled()) { const { id, ...row } = v; await (id ? apiPatch(`/api/v1/treasury/accounts/${id}`, row) : apiPost("/api/v1/treasury/accounts", row)); return; }
      const tenantId = await fetchTenantId();
      const { id, ...row } = v;
      const q = id ? db.from("bank_accounts").update(row).eq("id", id) : db.from("bank_accounts").insert({ ...row, tenant_id: tenantId });
      const { data, error } = await q.select("id");
      if (error) throw error;
      if (!data?.length) throw await catalogError("treasury", () => tr("treasury:common.refused_accounts"));
    },
    onSuccess: (_d, v) => { invalidateTreasury(qc); withCatalog("treasury", () => toast.success(v.id ? tr("treasury:common.account_updated") : tr("treasury:common.account_created"))); },
    onError: (e: Error) => toast.error(e.message),
  });
}

/** Activation / désactivation d'un compte (action groupée) ; la base garde ses contrôles (droit, compte utilisé). */
export async function setTreasuryAccountActive(id: string, active: boolean): Promise<void> {
  if (isApiEnabled()) { await apiPatch(`/api/v1/treasury/accounts/${id}`, { is_active: active }); return; }
  const { data, error } = await db.from("bank_accounts").update({ is_active: active }).eq("id", id).select("id");
  if (error) throw error;
  if (!data?.length) throw await catalogError("treasury", () => tr("treasury:common.refused_accounts"));
}

const rpc = async (name: string, args: Record<string, unknown>) => {
  if (isApiEnabled()) return apiPost<any>(`/api/v1/treasury/actions/${name}`, args);
  const { data, error } = await db.rpc(name, args);
  if (error) throw error;
  return data;
};
function useRpc<V>(fn: (v: V) => Promise<unknown>, ok: () => string) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => { invalidateTreasury(qc); withCatalog("treasury", () => toast.success(ok())); }, onError: (e: Error) => toast.error(e.message) });
}

/** Comptes attendus par type de compte de trésorerie, selon le référentiel comptable de la société (V424). */
export function useTreasuryPrefixes() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["treasury-account-prefixes", tenantId],
    enabled: !!tenantId,
    retry: false,
    queryFn: async () => Object.fromEntries((((await rpc("treasury_account_prefixes", {})) ?? []) as { account_type: TreasuryKind; prefixes: string[] | null }[])
      .map((r) => [r.account_type, r.prefixes])) as TreasuryPrefixes,
  });
}

/** Solde du grand livre à la date d'ouverture (V423), proposé à la création d'un compte de trésorerie. */
export function useOpeningProposal(glAccountId: string, date: string | null, enabled: boolean) {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["treasury-opening-proposal", tenantId, glAccountId, date],
    enabled: enabled && !!tenantId && !!glAccountId && !!date,
    retry: false,
    queryFn: async () => Number(await rpc("treasury_opening_proposal", { _gl_account: glAccountId, _date: date })),
  });
}

/** Reprise en trésorerie des pièces déjà au grand livre (V423) : mouvements créés, aucune écriture. */
export function useAdoptLedgerEntries() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (account: string) => Number(await rpc("adopt_ledger_entries", { _account: account })),
    onSuccess: (n) => { invalidateTreasury(qc); if (n) withCatalog("gl", () => toast.success(tr("gl:control.gap_adopt_done", { entries: n }))); else withCatalog("gl", () => toast.info(tr("gl:control.gap_adopt_none"))); },
    onError: (e: Error) => toast.error(e.message),
  });
}
export const useSetDefaultTreasuryAccount = () => useRpc((id: string) => rpc("set_default_treasury_account", { _account: id }), () => tr("treasury:common.default_saved"));
/** Annulation (V421) : écriture et mouvement(s) inverses ; un virement annule ses deux mouvements. */
export const useReverseTreasuryMovement = () => useRpc((v: { id: string; date: string; reason: string }) =>
  rpc("reverse_treasury_movement", { _transaction: v.id, _date: v.date, _reason: v.reason }), () => tr("treasury:common.movement_reversed"));
export const useTransferTreasury = () => useRpc((v: { from: string; to: string; date: string; amount: number; description: string; reference: string; received?: number | null; rate?: number | null; fees?: EntryLinePayload[] }) =>
  rpc("transfer_between_treasury_accounts", { _from: v.from, _to: v.to, _date: v.date, _amount: v.amount, _description: v.description || null, _reference: v.reference || null,
    _received: v.received ?? null, _rate: v.rate ?? null, _fees: v.fees?.length ? v.fees : null }),
  () => tr("treasury:common.transfer_saved"));

export type TreasuryMovement = {
  id: string; bank_account_id: string; transaction_date: string; description: string | null; amount: number; reference: string | null; source: string; is_reconciled: boolean;
  journal_entry_id: string | null; reversal_of: string | null; reversal_reason: string | null; journal_entry: { piece_number: string } | null;
  /** Compte en devise (V517) : valeur en monnaie de la société et cours ; rapprochement (V515). */
  base_amount?: number | null; exchange_rate?: number | null; match_id?: string | null;
};
export function useTreasuryMovements() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["bank-transactions", "v70", tenantId],
    enabled: !!tenantId,
    retry: false,
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<TreasuryMovement[]>("/api/v1/treasury/transactions");
      const all: any[] = [];
      for (let from = 0; ; from += 1000) {
        const { data, error } = await db.from("bank_transactions")
          .select("id, bank_account_id, transaction_date, description, amount, reference, source, is_reconciled, journal_entry_id, reversal_of, reversal_reason, created_at, base_amount, exchange_rate, match_id, journal_entry:journal_entries(piece_number)")
          .eq("tenant_id", tenantId).order("transaction_date", { ascending: false }).order("created_at", { ascending: false }).range(from, from + 999);
        if (error) throw error;
        all.push(...(data ?? []));
        if (!data || data.length < 1000) break;
      }
      return all as TreasuryMovement[];
    },
  });
}

export function useTreasuryRequireAccount() {
  const { data: tenantId } = useTenantId();
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: ["treasury-settings-v70", tenantId],
    enabled: !!tenantId,
    queryFn: async () => {
      if (isApiEnabled()) return !!(await apiGet<any>("/api/v1/treasury/settings"))?.require_treasury_account;
      const { data, error } = await db.from("treasury_settings").select("require_treasury_account").eq("tenant_id", tenantId).maybeSingle();
      if (error) throw error;
      return !!data?.require_treasury_account;
    },
  });
  const save = useMutation({
    mutationFn: async (v: boolean) => {
      if (isApiEnabled()) { await apiPut("/api/v1/treasury/settings", { require_treasury_account: v }); return; }
      const { data, error } = await db.from("treasury_settings")
        .upsert({ tenant_id: tenantId, require_treasury_account: v, updated_at: new Date().toISOString() }, { onConflict: "tenant_id" }).select("tenant_id");
      if (error) throw error;
      if (!data?.length) throw await catalogError("treasury", () => tr("treasury:common.refused_settings"));
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["treasury-settings-v70"] }); withCatalog("treasury", () => toast.success(tr("treasury:common.setting_saved"))); },
    onError: (e: Error) => toast.error(e.message),
  });
  return { query, save };
}

/** Ligne treasury_settings de la société (rapprochement, alertes) ; écriture avec treasury.settings (RLS). */
export function useTreasurySettingsRow() {
  const { data: tenantId } = useTenantId();
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: ["treasury-settings-row", tenantId],
    enabled: !!tenantId,
    queryFn: async (): Promise<Record<string, any>> => {
      if (isApiEnabled()) return (await apiGet<any>("/api/v1/treasury/settings")) ?? {};
      const { data, error } = await db.from("treasury_settings").select("*").eq("tenant_id", tenantId).maybeSingle();
      if (error) throw error;
      return data ?? {};
    },
  });
  const save = useMutation({
    mutationFn: async (patch: Record<string, unknown>) => {
      if (isApiEnabled()) { await apiPut("/api/v1/treasury/settings", patch); return; }
      const { data, error } = await db.from("treasury_settings")
        .upsert({ tenant_id: tenantId, ...patch, updated_at: new Date().toISOString() }, { onConflict: "tenant_id" }).select("tenant_id");
      if (error) throw error;
      if (!data?.length) throw await catalogError("treasury", () => tr("treasury:common.refused_settings"));
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["treasury-settings-row"] });
      qc.invalidateQueries({ queryKey: ["treasury-settings-v70"] });
      withCatalog("treasury", () => toast.success(tr("treasury:common.settings_saved")));
    },
    onError: (e: Error) => toast.error(e.message),
  });
  return { query, save };
}
