import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { apiGet, isApiEnabled } from "@/api/client";
import { AccountingAccess } from "@/components/AccountingAccess";
import { EntryLines } from "@/components/EntryLines";
import { EntryMaintenanceOrders } from "@/components/MaintenanceGlConcordance";
import type { EntryLine } from "@/lib/entry-lines";
import { tr } from "@/i18n";

interface PreviewEntry {
  entry_number: string; piece_number?: string | null; journal_code?: string | null; entry_date: string; status: string;
  batch?: { batch_number: string } | null; lines: EntryLine[] | null;
}

/**
 * Écriture comptable d'une pièce (comptes, débit, crédit), affichée dans son panneau de détail :
 * la preuve que la pièce est comptabilisée. Sur site, l'écriture est lue par l'API (/api/v1/gl/journal-entries/{id}).
 */
export function JournalEntryPreview({ entryId }: { entryId: string | null | undefined }) {
  return <AccountingAccess><JournalEntryContent entryId={entryId} /></AccountingAccess>;
}
function JournalEntryContent({ entryId }: { entryId: string | null | undefined }) {
  const api = isApiEnabled();
  const { data, isLoading, error } = useQuery({
    queryKey: ["journal-entry-preview", entryId],
    enabled: !!entryId,
    queryFn: async (): Promise<PreviewEntry | null> => {
      if (api) return apiGet<PreviewEntry>(`/api/v1/gl/journal-entries/${entryId}`);
      const { data, error } = await (supabase as any)
        .from("journal_entries")
        .select("entry_number, piece_number, journal_code, entry_date, status, batch:journal_batches(batch_number), lines:journal_lines(debit, credit, description, account:gl_accounts(code, name))")
        .eq("id", entryId)
        .maybeSingle();
      if (error) throw error;
      return data;
    },
  });

  return (
    <section aria-label={tr("documents:entry.title")} className="space-y-1">
      <p className="text-[10px] uppercase tracking-wider text-muted-foreground font-medium">{tr("documents:entry.title")}</p>
      {data?.status === "pending" && <p role="status" className="text-xs">{tr("documents:entry.pending_note")}</p>}
      {!entryId ? <p className="text-xs text-destructive">{tr("documents:entry.none")}</p>
        : isLoading ? <p className="text-xs text-muted-foreground">{tr("documents:entry.loading")}</p>
          : error || !data ? <p className="text-xs text-destructive">{tr("documents:entry.unreadable")}</p>
            : <EntryLines entry={{ piece: data.piece_number ?? data.entry_number, journal: data.journal_code ?? null, date: data.entry_date, status: data.status,
              glBatch: data.batch?.batch_number, lines: data.lines ?? [] }} />}
      <EntryMaintenanceOrders entryId={entryId} />
    </section>
  );
}
