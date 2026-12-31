import { useQuery } from "@tanstack/react-query";
import { apiGet, isApiEnabled } from "@/api/client";
import { supabase } from "@/integrations/supabase/client";

/** Vue d'ensemble d'un fournisseur (V623). Une partie `null` = droit absent ou module inactif, jamais « zéro ». */
export interface SupplierOverview {
  supplier_id: string;
  purchasing: null | {
    ordered_12m: number; open_orders: number; open_value: number; late_orders: number; average_lead_days: number | null; on_time_rate: number | null;
    orders_total: number; files_total: number;
    orders: { id: string; po_number: string; order_date: string; promised_date: string | null; status: string; total: number; value_remaining: number; followup_state: string | null; days_late: number | null }[];
    files: { id: string; file_number: string; status: string; eta: string | null; departure_date: string | null; tracking_state: string | null; as_supplier: boolean }[];
  };
  payables: null | {
    invoices_due: number; overdue: number; overdue_count: number; credit_notes: number; advances: number; net_balance: number; to_approve: number;
    last_payment: string | null; invoices_total: number; payments_total: number;
    invoices: { id: string; invoice_number: string; invoice_date: string; due_date: string | null; status: string; approval_status: string; total: number; outstanding: number }[];
    payments: { id: string; paid_date: string; kind: "payment" | "advance"; document_number: string; invoice_id: string | null; amount: number; payment_method: string | null; reference: string | null; reversal: boolean }[];
  };
  documents: { total: number; rows: { id: string; doc_type: string; doc_id: string; number: string; file_name: string; storage_path: string; uploaded_at: string; category_label: string | null }[] };
}

export function useSupplierOverview(id: string) {
  return useQuery({
    queryKey: ["supplier-overview", id], retry: false,
    queryFn: async (): Promise<SupplierOverview> => {
      if (isApiEnabled()) return apiGet<SupplierOverview>(`/api/v1/ap/suppliers/${id}/overview`);
      const { data, error } = await (supabase as any).rpc("supplier_overview", { _supplier: id });
      if (error) throw error;
      return data;
    },
  });
}
