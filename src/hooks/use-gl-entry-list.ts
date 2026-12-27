import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiGet, isApiEnabled } from "@/api/client";
import { supabase } from "@/integrations/supabase/client";
import { useTenantId } from "@/hooks/use-tenant";
import type { GlEntry } from "@/lib/gl-entries";
import { isTruncated, mergeEntries, monthBounds, OPEN_STATUSES, RECENT_LIMIT, scopeQuery, SEARCH_LIMIT, SEARCH_MIN, searchFilter, type EntryScope, type EntrySummaryRow } from "@/lib/gl-entry-scope";

const PAGE = 1000; // PostgREST plafonne une réponse à 1 000 lignes.

/** Lecture bornée dans le nuage, équivalente à celle de l'API : les plus récentes, plus tout ce qui reste à traiter. */
export async function readEntries<T extends { id: string; entry_date: string }>(tenantId: string, select: string, scope: EntryScope): Promise<T[]> {
  // Le numéro du lot journal est dans la table liée : elle devient obligatoire pour pouvoir filtrer dessus.
  const inner = "batch:journal_batches!inner(batch_number)";
  const columns = !scope.batch ? select : select.includes("batch:journal_batches(") ? select.replace("batch:journal_batches(batch_number)", inner) : `${select}, ${inner}`;
  const pages = async (max: number, open: boolean) => {
    const all: T[] = [];
    for (let from = 0; from < max; from += PAGE) {
      const size = Math.min(PAGE, max - from);
      let q = (supabase as any).from("journal_entries").select(columns).eq("tenant_id", tenantId);
      if (scope.period) { const { from: first, to } = monthBounds(scope.period); q = q.gte("entry_date", first).lte("entry_date", to); }
      if (scope.lot) q = q.eq("entry_batch_id", scope.lot);
      if (scope.batch) q = q.eq("batch.batch_number", scope.batch);
      if (scope.entry) q = q.eq("id", scope.entry);
      if (scope.q) q = q.or(searchFilter(scope.q));
      if (open) q = q.in("status", OPEN_STATUSES);
      const { data, error } = await q.order("entry_date", { ascending: false }).order("id").range(from, from + size - 1);
      if (error) throw error;
      all.push(...((data ?? []) as T[]));
      if (!data || data.length < size) break;
    }
    return all;
  };
  const recent = await pages(scope.limit ?? Infinity, false);
  // Limite non atteinte : tout est déjà là, brouillons compris.
  return isTruncated(recent.length, scope) ? mergeEntries(recent, await pages(Infinity, true)) : mergeEntries(recent);
}

const TRANSACTION_COLUMNS = "id, entry_number, piece_number, journal_code, entry_date, description, source, status, approval_status, entry_batch_id, entry_batch:gl_entry_batches(id, batch_number, description),"
  + " batch:journal_batches(batch_number), ar_invoices(entry_batch:ar_invoice_batches(id, batch_number)), ap_invoices(entry_batch:ap_invoice_batches(id, batch_number)), lines:journal_lines(debit, credit, description, account:gl_accounts(code, name))";

/** Écritures du grand livre avec leurs lots, dans une portée (mois, lot, écriture, recherche). */
export function useGLEntries(scope: EntryScope = { limit: RECENT_LIMIT }, enabled = true) {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["gl-transactions", tenantId, scope],
    enabled: enabled && !!tenantId,
    queryFn: () => isApiEnabled() ? apiGet<GlEntry[]>(`/api/v1/gl/transactions${scopeQuery(scope)}`) : readEntries<GlEntry>(tenantId!, TRANSACTION_COLUMNS, scope),
  });
}

/** Nombre et totaux exacts sur toute la société (V499). La clé garde le préfixe « journal-entries » : elle se relit avec les listes. */
export function useGlEntrySummary(range: { from: string; to: string } | null = null, enabled = true) {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["journal-entries", "summary", tenantId, range?.from ?? null, range?.to ?? null],
    enabled: enabled && !!tenantId,
    queryFn: async (): Promise<EntrySummaryRow[] | null> => {
      if (isApiEnabled()) return apiGet<EntrySummaryRow[]>(`/api/v1/gl/journal-entries/summary${range ? `?from=${range.from}&to=${range.to}` : ""}`);
      const { data, error } = await (supabase as any).rpc("gl_entry_summary", { _from: range?.from ?? null, _to: range?.to ?? null });
      if (error) throw error;
      return data ?? null;
    },
  });
}

/** Texte à chercher au serveur : assez long, une fois la frappe terminée, et seulement si la liste chargée est incomplète. */
export function useServerSearch(text: string, truncated: boolean, scope: EntryScope): EntryScope | null {
  const [q, setQ] = useState("");
  const wanted = truncated && text.trim().length >= SEARCH_MIN ? text.trim() : "";
  useEffect(() => { const t = setTimeout(() => setQ(wanted), 300); return () => clearTimeout(t); }, [wanted]);
  return wanted && q ? { ...scope, q, limit: SEARCH_LIMIT } : null;
}
