import { reversalDate } from "@/lib/gl-books";
import { BulkBar, BulkButton, check, useBulkRun, type Selection } from "@/components/BulkSelection";
import { DocumentPrintButtons } from "@/components/DocumentDetail";
import { GlTransferSelection } from "@/components/GlTransferSelection";
import { apiPost, isApiEnabled } from "@/api/client";
import { supabase } from "@/integrations/supabase/client";
import { useGlDocumentSettings } from "@/hooks/use-gl-books";
import { useGlEntryBatches, useMoveGlEntries } from "@/hooks/use-gl-entry-batches";
import { MissingRight } from "@/components/GlEntryScope";
import { useEntryRights } from "@/hooks/use-entry-rights";
import { useMyAccess } from "@/hooks/use-my-access";
import { usePostManualEntries, type ManualPosting } from "@/hooks/use-post-manual-entries";
import { useTenantCurrency } from "@/hooks/use-tenant-currency";
import { appConfirm, appPrompt } from "@/lib/app-dialogs";
import { entriesPrintout } from "@/lib/gl-printouts";
import { entryAmount, isPostableDraft, selectionCounted, type GlEntry } from "@/lib/gl-entries";
import { localIsoDate, formatNumber } from "@/lib/locale-format";
import { tr } from "@/i18n";

const fmt = (n: number) => formatNumber(n, { maximumFractionDigits: 2 });
const REFRESH = ["gl-transactions", "journal-entries", "gl-trial-balance", "account-balances", "gl-batches"];

/**
 * Actions sur les écritures cochées : transférer celles qui attendent, comptabiliser les brouillons manuels, imprimer,
 * contre-passer les écritures manuelles (une écriture d'un livre auxiliaire s'annule par sa pièce : avoir, annulation…).
 */
export function GlEntryBulkBar({ sel, onRefusals }: { sel: Selection<GlEntry>; onRefusals: (rows: ManualPosting[]) => void }) {
  const bulk = useBulkRun();
  const post = usePostManualEntries();
  const currency = useTenantCurrency();
  const { data: settings } = useGlDocumentSettings();
  const { data: access } = useMyAccess();
  // Un regroupement et ses origines cochés ensemble : montants et brouillard ne les comptent qu'une fois.
  const docs = selectionCounted(sel.chosen);
  const canReverse = !!access?.permissions.includes("accounting.reverse_entry");
  const { canEnter, canPost } = useEntryRights();
  const reversible = docs.filter((e) => e.source === "manual" && e.status === "posted");
  const drafts = docs.filter(isPostableDraft);
  const pending = sel.chosen.filter((e) => e.status === "pending");
  const debit = docs.reduce((t, e) => t + entryAmount(e, "debit"), 0);
  const move = useMoveGlEntries();
  const { data: batches = [] } = useGlEntryBatches(canEnter && drafts.length > 0);

  const postDrafts = async () => {
    const total = fmt(drafts.reduce((t, e) => t + entryAmount(e, "debit"), 0));
    if (!(await appConfirm(tr("gl:entries.confirm_post", { count: drafts.length, total, currency })))) return;
    post.mutate({ ids: drafts.map((e) => e.id) }, { onSuccess: (rows) => {
      onRefusals(rows.filter((r) => r.outcome === "refused"));
      // Les écritures refusées restent cochées, avec leur motif.
      sel.setAll(rows.filter((r) => r.outcome !== "refused").map((r) => r.entry_id), false);
    } });
  };

  return (
    <BulkBar count={sel.chosen.length} onClear={sel.clear} testId="bulk-bar-gl">
      <span className="text-muted-foreground tabular-nums">{fmt(debit)} {currency}</span>
      {pending.length > 0 && <GlTransferSelection entries={pending} label={tr("gl:entries.transfer_selection", { count: pending.length })} onDone={sel.clear} />}
      {(canEnter || canPost) && <BulkButton count={drafts.length} label={tr("gl:entries.post_drafts")} disabled={post.isPending || !canPost} title={canPost ? undefined : tr("gl:scope.missing_post_right")} onClick={() => void postDrafts()} />}
      {canEnter && !canPost && drafts.length > 0 && <MissingRight />}
      {canEnter && drafts.length > 0 && <select aria-label={tr("gl:entry_batches.move")} className="h-7 rounded-md border border-input bg-background px-2 text-xs max-md:min-h-11 max-md:max-w-full" value="" disabled={move.isPending}
        onChange={(e) => move.mutate({ entries: drafts.map((d) => d.id), batch: e.target.value === "none" ? null : e.target.value }, { onSuccess: sel.clear })}>
        <option value="" disabled>{tr("gl:entry_batches.move")}</option>
        <option value="none">{tr("gl:entry_batches.no_batch")}</option>
        {batches.map((b) => <option key={b.id} value={b.id}>{b.batch_number} · {b.description}</option>)}
      </select>}
      <DocumentPrintButtons testId="gl-bulk-print" build={() => entriesPrintout(docs, { title: tr("gl:transactions.brouillard_des_ecritures"), fileName: `brouillard-${localIsoDate()}`, currency, settings })} />
      {canReverse && <BulkButton count={reversible.length} label={tr("gl:transactions.contre_passer")} danger disabled={bulk.isPending}
        onClick={async () => {
          const reason = (await appPrompt(tr("gl:transactions.motif_de_la_contre_passation_de_length", { length: reversible.length })))?.trim();
          if (!reason) return;
          const dates = new Map(reversible.map((e) => [e.id, reversalDate(e.entry_date)]));
          bulk.mutate({ ids: reversible.map((e) => e.id), done: tr("gl:transactions.ecriture_s_contre_passee_s"), invalidate: REFRESH,
            run: async (id) => {
              if (isApiEnabled()) { await apiPost(`/api/v1/gl/journal-entries/${id}/reverse`, { reverse_date: dates.get(id), reason }); return; }
              check(await (supabase as any).rpc("reverse_journal_entry", { _entry_id: id, _reverse_date: dates.get(id), _reason: reason }));
            } }, { onSuccess: sel.clear });
        }} />}
    </BulkBar>
  );
}
