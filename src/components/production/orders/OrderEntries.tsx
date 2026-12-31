import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { apiGet, isApiEnabled } from "@/api/client";
import { EntryLink } from "@/components/AssetLedgerTabs";
import { LoadError } from "@/components/maintenance/MaintenanceCommon";
import { LinesTable } from "@/components/maintenance/common/lines";
import { supabase } from "@/integrations/supabase/client";
import { formatDate } from "@/lib/locale-format";
import { quantity } from "@/lib/production-orders";

interface OrderEntry { entry_id: string; piece_number: string | null; entry_date: string; description: string | null; status: string; amount: number | string }

/** Écritures du grand livre nées des mouvements et de la clôture d'un ordre (V636). La base les réserve à qui voit les coûts. */
export function OrderEntries({ tenant, orderId, version }: { tenant: string; orderId: string; version: number }) {
  const { t } = useTranslation("production");
  const q = useQuery({
    queryKey: ["production-order-entries", tenant, orderId, version], retry: false,
    queryFn: async (): Promise<OrderEntry[]> => {
      if (isApiEnabled()) return apiGet<OrderEntry[]>(`/api/v1/gl/production-orders/${orderId}/entries`);
      const { data, error } = await (supabase as any).rpc("production_order_entries", { _order: orderId });
      if (error) throw error;
      return data ?? [];
    },
  });
  if (q.error) return <LoadError query={q} />;
  return <LinesTable label={t("orders.entries")} empty={q.isLoading ? t("orders.loading") : t("orders.noEntry")}
    columns={[{ label: t("orders.entryPiece"), primary: true }, { label: t("orders.date"), whole: true }, { label: t("orders.entryLabel") },
      { label: t("orders.entryStatus") }, { label: t("orders.value"), numeric: true }]}
    rows={(q.data ?? []).map(e => ({ key: e.entry_id, cells: [<EntryLink key="link" entryId={e.entry_id}>{e.piece_number ?? "—"}</EntryLink>, formatDate(e.entry_date), e.description ?? "—",
      t(`orders.entryState.${e.status}`, { defaultValue: e.status }), quantity(e.amount, 2)] }))} />;
}
