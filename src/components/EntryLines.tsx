import { Link } from "react-router-dom";
import { Table } from "@/components/ui/table";
import { StatusBadge } from "@/components/StatusBadge";
import { useAccountingJournals } from "@/hooks/use-accounting-journals";
import { journalLabel, statusLabel } from "@/lib/gl-labels";
import { dateFr } from "@/lib/document-pdf";
import { entryLineLabel, entryTotals, sortEntryLines, type EntryLine } from "@/lib/entry-lines";
import { formatNumber } from "@/lib/locale-format";
import { tr } from "@/i18n";

const fmt = (n: number) => formatNumber(Number(n), { maximumFractionDigits: 2 });

export interface EntryView {
  /** Prévision d'un brouillon : ni numéro de pièce ni statut, rien n'est enregistré. */
  preview?: boolean;
  piece: string | null;
  journal: string | null;
  date: string | null;
  status: string | null;
  glBatch?: string | null;
  lines: readonly EntryLine[];
}

/** Numéro provisoire d'une écriture en attente : le numéro de pièce définitif est donné au transfert. */
export const pieceLabel = (e: Pick<EntryView, "preview" | "piece" | "status">) => e.preview ? tr("documents:entry.piece_draft")
  : e.status === "pending" && (e.piece ?? "").startsWith("ATT-") ? tr("documents:entry.piece_later") : e.piece ?? "—";
export const entryStateLabel = (e: Pick<EntryView, "preview" | "status">) => e.preview ? tr("documents:entry.preview") : statusLabel(e.status);

/** Une écriture : en-tête (journal, pièce, date, période, statut, lot), comptes débités et crédités, total équilibré. */
export function EntryLines({ entry, testId = "journal-entry-preview" }: { entry: EntryView; testId?: string }) {
  const { data: journals } = useAccountingJournals();
  const lines = sortEntryLines(entry.lines);
  const total = entryTotals(lines);
  const sections = lines.some((l) => l.sections);
  const facts: [string, React.ReactNode][] = [
    [tr("documents:entry.journal"), journalLabel(entry.journal, journals)], [tr("documents:entry.piece"), pieceLabel(entry)],
    [tr("documents:entry.date"), entry.date ? dateFr(entry.date) : "—"], [tr("documents:entry.period"), entry.date?.slice(0, 7) ?? "—"],
    [tr("documents:entry.status"), <StatusBadge key="s" status={entry.preview ? "info" : entry.status === "posted" ? "success" : "warning"} label={entryStateLabel(entry)} />],
    ...(entry.glBatch ? [[tr("documents:entry.gl_batch"), <Link key="l" to={`/journal/transactions?lot=${encodeURIComponent(entry.glBatch)}`}
      className="inline-flex items-center font-mono text-primary underline-offset-2 hover:underline max-md:min-h-11">{entry.glBatch}</Link>] as [string, React.ReactNode]] : []),
  ];
  return (
    <div data-testid={testId} className="@container min-w-0 space-y-2 text-xs">
      <dl className="flex flex-wrap gap-x-6 gap-y-2">
        {facts.map(([label, value]) => <div key={label} className="min-w-0"><dt className="text-muted-foreground">{label}</dt><dd className="font-medium">{value}</dd></div>)}
      </dl>
      {entry.preview && <p className="text-muted-foreground">{tr("documents:entry.preview_note")}</p>}
      {/* Intitulé et libellé passent sous le numéro du compte quand la place manque (téléphone, panneau étroit). */}
      <Table aria-label={tr("documents:entry.caption")} className="w-full text-xs">
        <thead className="border-b border-border text-muted-foreground"><tr>
          <th scope="col" className="p-2 text-left font-medium">{tr("documents:entry.account")}</th>
          <th scope="col" className="hidden p-2 text-left font-medium @xl:table-cell">{tr("documents:entry.name")}</th>
          <th scope="col" className="hidden p-2 text-left font-medium @xl:table-cell">{tr("documents:entry.label")}</th>
          {sections && <th scope="col" className="hidden p-2 text-left font-medium @xl:table-cell">{tr("documents:entry.sections")}</th>}
          <th scope="col" className="p-2 text-right font-medium">{tr("documents:entry.debit")}</th>
          <th scope="col" className="p-2 text-right font-medium">{tr("documents:entry.credit")}</th>
        </tr></thead>
        <tbody>
          {lines.map((l, i) => (
            <tr key={i} className="border-b border-border align-top">
              <td className="p-2"><span className="font-mono font-medium">{l.account?.code ?? "—"}</span>
                <span className="block text-muted-foreground @xl:hidden"> {l.account?.name}{l.sections ? ` · ${l.sections}` : ""}</span></td>
              <td className="hidden p-2 @xl:table-cell">{l.account?.name}</td>
              <td className="hidden p-2 @xl:table-cell">{entryLineLabel(l.description)}</td>
              {sections && <td className="hidden p-2 @xl:table-cell">{l.sections}</td>}
              <td className="whitespace-nowrap p-2 text-right tabular-nums">{Number(l.debit) ? fmt(l.debit) : ""}</td>
              <td className="whitespace-nowrap p-2 text-right tabular-nums">{Number(l.credit) ? fmt(l.credit) : ""}</td>
            </tr>))}
        </tbody>
        <tfoot className="font-semibold"><tr>
          <td className="p-2">{tr("documents:entry.total")} <span className={total.gap ? "text-destructive" : "font-normal text-muted-foreground"}>
            ({total.gap ? tr("documents:entry.unbalanced", { gap: fmt(total.gap) }) : tr("documents:entry.balanced")})</span></td>
          <td className="hidden @xl:table-cell" /><td className="hidden @xl:table-cell" />{sections && <td className="hidden @xl:table-cell" />}
          <td className="whitespace-nowrap p-2 text-right tabular-nums">{fmt(total.debit)}</td>
          <td className="whitespace-nowrap p-2 text-right tabular-nums">{fmt(total.credit)}</td>
        </tr></tfoot>
      </Table>
    </div>
  );
}
