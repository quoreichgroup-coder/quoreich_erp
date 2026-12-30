import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { apiGet, isApiEnabled } from "@/api/client";
import { AccountingAccess } from "@/components/AccountingAccess";
import { EntryLink } from "@/components/AssetLedgerTabs";
import { LinesTable } from "@/components/maintenance/common/lines";
import { useTenantId } from "@/hooks/use-tenant";
import { supabase } from "@/integrations/supabase/client";
import { formatDate, formatNumber } from "@/lib/locale-format";

interface PurchaseEntry { entry_id: string; piece_number: string | null; entry_date: string; description: string | null; status: string; amount: number | string }
type Props = { kind: "receipt" | "return" | "import_file"; id: string };

/** Écritures du grand livre nées d'une réception, d'un retour fournisseur ou d'un dossier d'import (V642). */
export function PurchaseEntries(props: Props) {
  return <AccountingAccess><Entries {...props} /></AccountingAccess>;
}

function Entries({ kind, id }: Props) {
  const { t } = useTranslation("procurement");
  const { data: tenantId } = useTenantId();
  const q = useQuery({
    queryKey: ["purchase-entries", tenantId, kind, id], enabled: !!tenantId, retry: false,
    queryFn: async (): Promise<PurchaseEntry[]> => {
      if (isApiEnabled()) return apiGet<PurchaseEntry[]>(`/api/v1/procurement/documents/${kind}/${id}/entries`);
      const { data, error } = await (supabase as any).rpc("purchase_document_entries", { _kind: kind, _id: id });
      if (error) throw error;
      return data ?? [];
    },
  });
  return (
    <section className="space-y-2" data-testid="purchase-entries">
      <p className="text-xs font-medium">{t("entries.title")}</p>
      <LinesTable label={t("entries.title")} empty={q.isError ? t("shared.loading_unavailable") : q.isPending ? t("shared.loading") : t("entries.none")}
        columns={[{ label: t("entries.piece"), primary: true }, { label: t("entries.date"), whole: true }, { label: t("shared.description") }, { label: t("entries.amount"), numeric: true }]}
        rows={(q.data ?? []).map((e) => ({ key: e.entry_id, cells: [<EntryLink key="link" entryId={e.entry_id}>{e.piece_number ?? t("entries.pending")}</EntryLink>,
          formatDate(e.entry_date), e.description ?? "—", formatNumber(Number(e.amount))] }))} />
    </section>
  );
}
