import { apiGet, isApiEnabled } from "@/api/client";
import { supabase } from "@/integrations/supabase/client";

/** Factures d'un même statut et d'une même échéance (vide une fois payées). */
export interface InvoiceTotal { status: string; due_date: string | null; total: number; amount_paid: number | null; count: number }
/** Règlements d'un mois ; payment_date est le premier jour du mois. */
export interface PaymentTotal { payment_type: string; payment_date: string; amount: number }
export interface PilotageTotals { ar: InvoiceTotal[]; ap: InvoiceTotal[]; payments: PaymentTotal[] }

/** Totaux additionnés par la base (nuage) : Supabase coupe une lecture à 1 000 lignes, le navigateur ne peut pas les faire. */
export async function fetchPilotageTotals(): Promise<PilotageTotals> {
  const { data, error } = await (supabase as any).rpc("pilotage_totals");
  if (error) throw error;
  return data as PilotageTotals;
}

/** Règlements par mois et par type. */
export async function fetchPaymentTotals(): Promise<PaymentTotal[]> {
  return isApiEnabled() ? apiGet<PaymentTotal[]>("/api/v1/pilotage/payments") : (await fetchPilotageTotals()).payments;
}

export const paymentsOf = (t: Pick<PilotageTotals, "payments">, type: string) => t.payments.filter((p) => p.payment_type === type);
