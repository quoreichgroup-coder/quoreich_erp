import { readAll } from "@/lib/all-pages";
import React, { lazy, Suspense } from "react";
import type { TransferModule } from "@/hooks/use-gl-transfer";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { GLBatchHistory, GLPostingKPIs, type GLBatch } from "@/components/GLPostingConfig";
import { apiGet, isApiEnabled } from "@/api/client";
import { tr } from "@/i18n";
import { useMyAccess } from "@/hooks/use-my-access";
import { AccountingAccess } from "@/components/AccountingAccess";

// Lots réels du grand livre (V38) : un lot par société, journal et mois, alimenté à l'insertion de
// chaque écriture des livres auxiliaires. Avant V38, ces écrans regroupaient dans le navigateur les
// 200 dernières écritures par module et par jour, avec des numéros de lot et des journaux inventés.
// Le journal de banque (BQ) reçoit les encaissements comme les paiements : il est montré côté
// clients, fournisseurs et trésorerie.
const MODULE_JOURNALS: Record<string, string[]> = {
  AR: ["VT", "BQ"],
  AP: ["AC", "BQ"],
  Procurement: ["AC"],
  Treasury: ["BQ"],
  Payroll: ["PA"],
  Sales: ["VT"],
  // Amortissements, cessions et mouvements de stock passent au journal des opérations diverses.
  Assets: ["OD"],
  Inventory: ["OD"],
};
// Transfert du module, à côté de ses lots. Ventes n'a pas de transfert propre : ses factures sont celles de Clients.
const MODULE_TRANSFER: Record<string, TransferModule | undefined> = {
  AR: "AR", AP: "AP", Procurement: "PURCHASING", Treasury: "TREASURY", Inventory: "INVENTORY",
};
// Chargé à part : le tableau de bord lit ce fichier sans jamais transférer.
const TransferAction = lazy(() => import("@/components/GlTransferPanel").then((m) => ({ default: m.GlTransferAction })));
const TransferSelection = lazy(() => import("@/components/GlTransferSelection").then((m) => ({ default: m.GlTransferSelection })));
const JOURNAL_MODULE: Record<string, string> = { VT: "AR", AC: "AP", BQ: "Treasury", PA: "Payroll", OD: "GL" };

type BatchRow = {
  id: string; batch_number: string; journal_code: string; journal_label: string; period: string;
  entry_count: number; total_debit: number; total_credit: number; pending_count?: number; pending_debit?: number; draft_count?: number; first_piece: string | null;
  last_piece: string | null; status: "open" | "closed"; created_at: string;
};

export function useGLBatches(moduleFilter?: string, enabled = true) {
  return useQuery({
    enabled,
    queryKey: ["gl-batches", moduleFilter ?? "all"],
    queryFn: async (): Promise<GLBatch[]> => {
      const journals = moduleFilter ? MODULE_JOURNALS[moduleFilter] : undefined;
      let q = (supabase as any).from("journal_batch_summary").select("*").order("period", { ascending: false });
      if (journals) q = q.in("journal_code", journals);
      const { data, error } = isApiEnabled() ? { data: await apiGet<BatchRow[]>(`/api/v1/gl/batches${journals ? `?journals=${journals.join(",")}` : ""}`), error: null } : await readAll(q);
      if (error) throw error;
      return ((data ?? []) as BatchRow[]).map((b) => ({
        id: b.batch_number,
        uuid: b.id,
        period: b.period,
        module: JOURNAL_MODULE[b.journal_code] ?? "GL",
        journalLabel: b.journal_label,
        pieces: b.first_piece ? `${b.first_piece} → ${b.last_piece}` : null,
        entries: Number(b.entry_count),
        pending: Number(b.pending_count ?? 0),
        pendingDebit: Number(b.pending_debit ?? 0),
        drafts: Number(b.draft_count ?? 0),
        totalDebit: Number(b.total_debit),
        totalCredit: Number(b.total_credit),
        journal: b.journal_code,
        closed: b.status === "closed",
      }));
    },
  });
}

/** All batches grouped by module */
export function useGLBatchesByModule() {
  const { data: batches = [], ...rest } = useGLBatches();
  const byModule: Record<string, GLBatch[]> = {};
  for (const b of batches) {
    if (!byModule[b.module]) byModule[b.module] = [];
    byModule[b.module].push(b);
  }
  return { data: byModule, batches, ...rest };
}

/** Live wrapper components */
export function GLPostingKPIsLive({ module }: { module: string }) {
  return React.createElement(AccountingAccess, { children: React.createElement(PostingKPIsContent, { module }) });
}
function PostingKPIsContent({ module }: { module: string }) {
  const { data: batches = [] } = useGLBatches(module);
  return React.createElement(GLPostingKPIs, { batches });
}

/** `selectable` : les lots se cochent pour être transférés ensemble (écran du grand livre, avec le droit de transfert). */
export function GLBatchHistoryLive({ module, selectable }: { module: string; selectable?: boolean }) {
  return React.createElement(AccountingAccess, { children: React.createElement(BatchHistoryContent, { module, selectable }) });
}
function BatchHistoryContent({ module, selectable }: { module: string; selectable?: boolean }) {
  const { data: access } = useMyAccess();
  const { data: batches = [], isLoading, error } = useGLBatches(module);
  if (isLoading) return React.createElement("p", { role: "status", className: "p-4 text-sm text-muted-foreground" }, tr("gl:batches.loading"));
  // Une lecture refusée ne doit pas s'afficher « Aucun lot ».
  if (error) return React.createElement("p", { role: "alert", className: "p-4 text-sm text-destructive" }, (error as Error).message);
  const transfer = MODULE_TRANSFER[module];
  const bulk = selectable && access?.permissions.includes("accounting.transfer") ? (chosen: GLBatch[], clear: () => void) => React.createElement(Suspense, { fallback: null },
    React.createElement(TransferSelection, { batches: chosen.map((b) => b.uuid!), label: tr("gl:entries.transfer_batches", { count: chosen.length }), onDone: clear })) : undefined;
  return React.createElement("div", { className: "space-y-4" }, React.createElement(GLBatchHistory, { batches, bulk }),
    transfer && React.createElement(Suspense, { fallback: null }, React.createElement(TransferAction, { module: transfer })));
}
