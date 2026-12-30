import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { apiPost, isApiEnabled } from "@/api/client";
import { invalidateTreasury } from "@/lib/ledger-refresh";
import type { Allocation, SettlementKind } from "@/lib/settlement";
import { tr } from "@/i18n";
import { withCatalog, catalogError } from "@/lib/catalog-message";

export type SettlementInput = {
  partyId: string;
  paymentDate: string;
  paymentMethod: string;
  /** Compte de trésorerie (V70) ; à défaut, le compte par défaut du mode de paiement. */
  bankAccountId?: string | null;
  reference: string;
  allocations: Allocation[];
  /** Cours du paiement pour un règlement en devise (V124) ; vide = cours enregistré du jour. */
  exchangeRate?: number | null;
};

/**
 * Règlement d'un tiers réparti sur ses factures : record_settlement (V36), une transaction, tout
 * ou rien, tiers contrôlé en base. Sur site, l'API Java n'expose encore que l'encaissement
 * facture par facture (Lot 2) : les imputations y partent une à une, et un refus en cours de
 * route est signalé avec ce qui a déjà été enregistré.
 */
export function useRecordSettlement(kind: SettlementKind) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (s: SettlementInput) => {
      if (kind === "ar" && isApiEnabled()) {
        let faites = 0;
        for (const a of s.allocations) {
          try {
            await apiPost(`/api/v1/ar/invoices/${a.invoice_id}/payments`, {
              amount: a.amount ?? null, paymentDate: s.paymentDate, paymentMethod: s.paymentMethod, reference: s.reference,
              ...(a.fx_amount != null ? { fxAmount: a.fx_amount, exchangeRate: s.exchangeRate ?? null } : {}),
            });
            faites += 1;
          } catch (e) {
            const msg = e instanceof Error ? e.message : String(e);
            throw faites ? await catalogError("receivables", () => tr("receivables:messages.allocations_then_refused", { count: faites, message: msg })) : new Error(msg);
          }
        }
        return;
      }
      if (kind === "ap" && isApiEnabled()) {
        await apiPost("/api/v1/ap/settlements", { party_id: s.partyId, payment_date: s.paymentDate, payment_method: s.paymentMethod, reference: s.reference,
          allocations: s.allocations, bank_account_id: s.bankAccountId ?? null, exchange_rate: s.exchangeRate ?? null });
        return;
      }
      const { error } = await (supabase as any).rpc("record_settlement", {
        _kind: kind,
        _party_id: s.partyId,
        _payment_date: s.paymentDate,
        _payment_method: s.paymentMethod,
        _reference: s.reference,
        _allocations: s.allocations,
        ...(s.bankAccountId ? { _bank_account_id: s.bankAccountId } : {}),
        ...(s.exchangeRate ? { _exchange_rate: s.exchangeRate } : {}),
      });
      if (error) throw error;
    },
    onSuccess: (_d, s) => {
      qc.invalidateQueries({ queryKey: [kind === "ar" ? "ar-invoices" : "ap-invoices"] });
      qc.invalidateQueries({ queryKey: [kind === "ar" ? "ar-payments" : "ap-payments"] });
      invalidateTreasury(qc);
      withCatalog("receivables", () => toast.success(kind === "ar" ? tr("receivables:messages.receipt_on_invoices", { count: s.allocations.length }) : tr("receivables:messages.payment_on_invoices", { count: s.allocations.length })));
    },
    onError: (e: Error) => toast.error(e.message),
  });
}
