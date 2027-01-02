import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { apiGet, isApiEnabled } from "@/api/client";
import { daysOutstanding, fetchPilotageTotals, paymentsOf, type InvoicedTotal, type InvoiceTotal, type PaymentTotal } from "@/lib/pilotage-totals";

export interface DashboardKpis {
  totalAROutstanding: number;
  totalAPOutstanding: number;
  arInvoiceCount: number;
  apInvoiceCount: number;
  customerCount: number;
  supplierCount: number;
  arPaidThisMonth: number;
  apPaidThisMonth: number;
  dso: number | null;
  dpo: number | null;
}

export function useDashboardKpis() {
  return useQuery({
    queryKey: ["dashboard-kpis"],
    queryFn: async (): Promise<DashboardKpis> => {
      if (isApiEnabled()) {
        const d = await apiGet<any>("/api/v1/pilotage/dashboard");
        return dashboardKpis(d.ar, d.ap, d.customers, d.suppliers, d.arPayments, d.apPayments, d.sales, d.purchases);
      }
      const [t, custRes, supRes] = await Promise.all([
        fetchPilotageTotals(),
        supabase.from("customers").select("id", { count: "exact", head: true }),
        supabase.from("suppliers").select("id", { count: "exact", head: true }),
      ]);
      if (custRes.error) throw custRes.error;
      if (supRes.error) throw supRes.error;
      return dashboardKpis(t.ar, t.ap, custRes.count || 0, supRes.count || 0, paymentsOf(t, "ar_receipt"), paymentsOf(t, "ap_payment"), t.sales, t.purchases);
    },
    staleTime: 10000, // Data considered fresh for 10s (realtime handles updates)
  });
}

const countOf = (rows: InvoiceTotal[]) => rows.reduce((s, r) => s + r.count, 0);

export function dashboardKpis(arInvoices: InvoiceTotal[], apInvoices: InvoiceTotal[], customerCount: number, supplierCount: number, arPayments: PaymentTotal[], apPayments: PaymentTotal[], sales?: InvoicedTotal, purchases?: InvoicedTotal): DashboardKpis {

      const totalAROutstanding = arInvoices
        .filter(i => i.status !== "paid")
        .reduce((s, i) => s + (i.total - i.amount_paid), 0);

      const totalAPOutstanding = apInvoices
        .filter(i => i.status !== "paid")
        .reduce((s, i) => s + (i.total - i.amount_paid), 0);

      const now = new Date();
      const monthStart = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`;

      const arPaidThisMonth = arPayments
        .filter(p => p.payment_date >= monthStart)
        .reduce((s, p) => s + p.amount, 0);

      const apPaidThisMonth = apPayments
        .filter(p => p.payment_date >= monthStart)
        .reduce((s, p) => s + p.amount, 0);

      const dso = daysOutstanding(totalAROutstanding, sales);
      const dpo = daysOutstanding(totalAPOutstanding, purchases);

      return {
        totalAROutstanding,
        totalAPOutstanding,
        arInvoiceCount: countOf(arInvoices),
        apInvoiceCount: countOf(apInvoices),
        customerCount,
        supplierCount,
        arPaidThisMonth,
        apPaidThisMonth,
        dso,
        dpo,
      };
}

export function useRecentTransactions() {
  return useQuery({
    queryKey: ["recent-transactions"],
    queryFn: async () => {
      const [arRes, apRes] = isApiEnabled()
        ? await apiGet<any>("/api/v1/pilotage/recent").then((d) => [{ data: d.ar }, { data: d.ap }])
        : await Promise.all([
        supabase.from("ar_invoices")
          .select("id, invoice_number, total, status, invoice_date, customer:customers(name)")
          .order("created_at", { ascending: false })
          .limit(5),
        supabase.from("ap_invoices")
          .select("id, invoice_number, total, status, invoice_date, supplier:suppliers(name)")
          .order("created_at", { ascending: false })
          .limit(5),
      ]);

      const transactions = [
        ...(arRes.data || []).map(i => ({
          id: i.id,
          number: i.invoice_number,
          party: (i.customer as any)?.name || "—",
          amount: i.total,
          type: "AR" as const,
          status: i.status,
          date: i.invoice_date,
        })),
        ...(apRes.data || []).map(i => ({
          id: i.id,
          number: i.invoice_number,
          party: (i.supplier as any)?.name || "—",
          amount: i.total,
          type: "AP" as const,
          status: i.status,
          date: i.invoice_date,
        })),
      ].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 10);

      return transactions;
    },
  });
}
