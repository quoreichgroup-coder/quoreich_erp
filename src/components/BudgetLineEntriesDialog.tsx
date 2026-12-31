import { useState } from "react";
import { Link } from "react-router-dom";
import { Loader2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { i18n, tr } from "@/i18n";
import { formatDate, formatNumber } from "@/lib/locale-format";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table } from "@/components/ui/table";
import { StatusBadge } from "@/components/StatusBadge";
import { PaginationBar } from "@/components/DataTableControls";
import { useBudgetLineEntries } from "@/hooks/use-budget-control";

const PAGE = 100;
const fmt = (n: number) => formatNumber(Number(n || 0), { maximumFractionDigits: 2 });
/** Origine traduite quand elle est connue du catalogue, sinon le code brut. */
const sourceName = (code: string) => (i18n.exists(`common:gl_labels.sources.${code}`) ? tr(`common:gl_labels.sources.${code}`) : code);

/**
 * Budget → Transactions → « Engagé et disponible » : les écritures qui font le réalisé d'une ligne de budget
 * (budget_line_entries, V476). Chaque pièce ouvre le grand livre ; une écriture « en attente » de transfert
 * compte déjà dans le réalisé.
 */
export function BudgetLineEntriesDialog({ lineId, label, onClose }: { lineId: string; label: string; onClose: () => void }) {
  useTranslation("budget");
  const { data: entries = [], isPending, error } = useBudgetLineEntries(lineId);
  const [page, setPage] = useState(0);
  const total = entries.reduce((t, e) => t + e.amount, 0);
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-3xl" data-testid="budget-line-entries">
        <DialogHeader><DialogTitle className="text-sm">{tr("budget:entries.title", { label })}</DialogTitle>
          <DialogDescription className="text-xs">{tr("budget:entries.desc")}</DialogDescription></DialogHeader>
        {error && <p className="text-xs text-destructive" role="alert">{(error as Error).message}</p>}
        {isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : (
          <div className="max-h-[60vh] overflow-auto">
            <Table aria-label={tr("budget:entries.aria")} className="w-full text-xs min-w-[40rem]">
              <thead><tr className="text-muted-foreground border-b border-border"><th className="text-left p-1">{tr("budget:entries.piece")}</th><th className="text-left">{tr("budget:shared.date")}</th>
                <th className="text-left">{tr("budget:shared.account")}</th><th className="text-left">{tr("budget:entries.description")}</th><th className="text-left">{tr("budget:entries.source")}</th>
                <th className="text-right pr-1">{tr("budget:shared.amount")}</th></tr></thead>
              <tbody>
                {entries.length === 0 && <tr><td colSpan={6} className="p-3 text-center text-muted-foreground">{tr("budget:entries.none")}</td></tr>}
                {entries.slice(page * PAGE, (page + 1) * PAGE).map((e, i) => (
                  <tr key={`${e.entry_id}-${e.account_code}-${i}`} data-testid="budget-line-entry" className="border-b border-border/50">
                    <td className="p-1 whitespace-nowrap"><Link className="font-mono text-primary underline-offset-2 hover:underline" to={`/journal/transactions?entry=${e.entry_id}`}>{e.piece_number}</Link>
                      {e.entry_status === "pending" && <span className="ml-1.5"><StatusBadge status="warning" label={tr("budget:entries.pending")} /></span>}</td>
                    <td className="whitespace-nowrap">{formatDate(e.entry_date)}</td><td className="font-mono">{e.account_code}</td><td>{e.description ?? ""}</td>
                    <td>{sourceName(e.source)}</td><td className="text-right tabular-nums pr-1">{fmt(e.amount)}</td>
                  </tr>))}
                {entries.length > 0 && <tr className="font-semibold bg-muted/20"><td className="p-1" colSpan={5}>{tr("budget:entries.total", { n: entries.length })}</td>
                  <td className="text-right tabular-nums pr-1">{fmt(total)}</td></tr>}
              </tbody>
            </Table>
            <PaginationBar page={page} totalPages={Math.ceil(entries.length / PAGE)} totalItems={entries.length} pageSize={PAGE} onPageChange={setPage} />
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
