import { Loader2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Table } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { useJournalEntries } from "@/hooks/use-journal-data";
import { useTenantCurrency } from "@/hooks/use-tenant-currency";
import { tr } from "@/i18n";
import { entryStatusLabel, sourceLabel } from "@/lib/gl-labels";
import { currencyDigits, formatDate, formatNumber } from "@/lib/locale-format";

const statusStyle: Record<string, string> = {
  posted: "bg-success/10 text-success border-success/20",
  draft: "bg-muted text-muted-foreground border-border",
  reversed: "bg-accent text-accent-foreground border-border",
};

const TH = "py-2 px-4 text-[11px] uppercase tracking-wider text-muted-foreground font-medium";

export function RecentTransactions() {
  // Charge le catalogue du grand livre et redessine le tableau au changement de langue.
  useTranslation("gl");
  const { data: entries = [], isLoading, error } = useJournalEntries();
  const currency = useTenantCurrency();
  const fmt = (n: number) => (n ? formatNumber(n, { maximumFractionDigits: currencyDigits(currency) }) : "—");

  const recent = entries.slice(0, 5);

  return (
    <div className="bg-card rounded-lg border border-border">
      <div className="px-4 py-3 border-b border-border">
        <h3 className="text-sm font-medium text-card-foreground">{tr("gl:recent.title")}</h3>
      </div>
      {isLoading ? (
        <div role="status" aria-label={tr("gl:recent.loading")} className="flex items-center justify-center py-8"><Loader2 aria-hidden="true" className="w-4 h-4 animate-spin text-muted-foreground" /></div>
      ) : error ? (
        // Un échec de lecture ne doit pas se lire « aucune écriture ».
        <p role="alert" className="px-4 py-6 text-center text-xs text-destructive">{tr("gl:recent.load_error")}</p>
      ) : (
        <div className="overflow-x-auto">
          <Table aria-label={tr("gl:recent.title")} className="w-full text-sm">
            <thead>
              <tr className="border-b border-border">
                <th className={`text-left ${TH}`}>{tr("gl:recent.date")}</th>
                <th className={`text-left ${TH}`}>{tr("gl:recent.reference")}</th>
                <th className={`text-left ${TH}`}>{tr("gl:recent.description")}</th>
                <th className={`text-right ${TH}`}>{tr("gl:recent.debit", { currency })}</th>
                <th className={`text-right ${TH}`}>{tr("gl:recent.credit", { currency })}</th>
                <th className={`text-center ${TH}`}>{tr("gl:recent.status")}</th>
              </tr>
            </thead>
            <tbody>
              {recent.length === 0 && (
                <tr><td colSpan={6} className="py-6 text-center text-xs text-muted-foreground">{tr("gl:recent.empty")}</td></tr>
              )}
              {recent.map((entry) => {
                const totalDebit = entry.lines.reduce((s, l) => s + Number(l.debit), 0);
                const totalCredit = entry.lines.reduce((s, l) => s + Number(l.credit), 0);
                return (
                  <tr key={entry.id} className="border-b border-border/50 last:border-0 hover:bg-muted/30 transition-colors">
                    <td className="py-2.5 px-4 text-muted-foreground tabular-nums text-xs whitespace-nowrap">{formatDate(entry.entry_date)}</td>
                    <td className="py-2.5 px-4 text-muted-foreground text-xs font-mono">{entry.entry_number.slice(0, 20)}</td>
                    <td title={entry.description || sourceLabel(entry.source)} className="py-2.5 px-4 text-card-foreground font-medium text-xs truncate max-w-[200px]">{entry.description || sourceLabel(entry.source)}</td>
                    <td className="py-2.5 px-4 text-right text-card-foreground tabular-nums text-xs whitespace-nowrap">{fmt(totalDebit)}</td>
                    <td className="py-2.5 px-4 text-right text-success font-medium tabular-nums text-xs whitespace-nowrap">{fmt(totalCredit)}</td>
                    <td className="py-2.5 px-4 text-center">
                      <Badge variant="outline" className={`text-[10px] whitespace-nowrap ${statusStyle[entry.status] ?? ""}`}>
                        {entryStatusLabel(entry)}
                      </Badge>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        </div>
      )}
    </div>
  );
}
