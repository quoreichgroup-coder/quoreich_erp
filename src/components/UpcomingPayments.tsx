import { CalendarClock, Loader2 } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { apiGet, isApiEnabled } from "@/api/client";
import { format, parseISO } from "date-fns";
import { enGB, fr } from "date-fns/locale";
import { localIsoDate, formatNumber } from "@/lib/locale-format";
import { useTenantCurrency } from "@/hooks/use-tenant-currency";
import { useTranslation } from "react-i18next";
import { i18n, tr } from "@/i18n";

const fmt = (n: number) => formatNumber(n, { maximumFractionDigits: 3 });

const dueText = (date: string) => format(parseISO(date), "d MMM yyyy", { locale: i18n.language === "en" ? enGB : fr });

export function UpcomingPayments() {
  useTranslation("pilotage");
  const currency = useTenantCurrency();
  const { data: invoices = [], isLoading } = useQuery({
    queryKey: ["upcoming-ap-payments"],
    queryFn: async () => {
      const today = localIsoDate();
      if (isApiEnabled()) return apiGet<any[]>("/api/v1/pilotage/upcoming-payables");
      const { data, error } = await supabase
        .from("ap_installment_status" as never)
        .select("id:invoice_id, installment_no, invoice_number, due_date, total:amount, amount_paid:settled, supplier_id")
        .eq("approval_status", "approved")
        .neq("status", "paid")
        .neq("status", "cancelled")
        .gt("outstanding", 0)
        .gte("due_date", today)
        .order("due_date", { ascending: true })
        .limit(5);
      if (error) throw error;
      const rows = (data || []) as any[];
      if (!rows.length) return rows;
      // Les noms se lisent à part : la vue des échéances n'a pas de lien déclaré vers les fournisseurs.
      const { data: names, error: namesError } = await supabase.from("suppliers").select("id, name").in("id", [...new Set(rows.map((r) => r.supplier_id))]);
      if (namesError) throw namesError;
      return rows.map((r) => ({ ...r, supplier: names?.find((s) => s.id === r.supplier_id) }));
    },
  });

  return (
    <div className="bg-card rounded-lg border border-border">
      <div className="px-4 py-3 border-b border-border">
        <h3 className="text-sm font-medium text-card-foreground">{tr("pilotage:upcoming.title")}</h3>
      </div>
      {isLoading ? (
        <div className="flex items-center justify-center py-8"><Loader2 className="w-4 h-4 animate-spin text-muted-foreground" /></div>
      ) : invoices.length === 0 ? (
        <div className="px-4 py-8 text-center text-xs text-muted-foreground">{tr("pilotage:upcoming.empty")}</div>
      ) : (
        <div className="divide-y divide-border">
          {invoices.map((inv) => (
            <div key={`${inv.id}|${inv.installment_no}`} className="flex items-center justify-between px-4 py-3 hover:bg-muted/30 transition-colors flex-wrap gap-3">
              <div className="flex items-center gap-3">
                <CalendarClock className="w-4 h-4 text-muted-foreground" />
                <div>
                  <p className="text-xs font-medium text-card-foreground">{(inv.supplier as any)?.name || inv.invoice_number}</p>
                  <p className="text-[11px] text-muted-foreground">{dueText(inv.due_date)}</p>
                </div>
              </div>
              <span className="text-xs font-medium text-card-foreground tabular-nums">{fmt(inv.total - inv.amount_paid)} {currency}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
