import { BulkBar, BulkButton, check, useBulkRun, type Selection } from "@/components/BulkSelection";
import { DocumentPrintButtons } from "@/components/DocumentDetail";
import { GlTransferSelection } from "@/components/GlTransferSelection";
import { apiPost, isApiEnabled } from "@/api/client";
import { supabase } from "@/integrations/supabase/client";
import { useGlDocumentSettings } from "@/hooks/use-gl-books";
import { useMyAccess } from "@/hooks/use-my-access";
import { usePostManualEntries, type ManualPosting } from "@/hooks/use-post-manual-entries";
import { useTenantCurrency } from "@/hooks/use-tenant-currency";
import { appConfirm, appPrompt } from "@/lib/app-dialogs";
import { dateFr } from "@/lib/document-pdf";
import { printSignatures } from "@/lib/gl-books";
import { entryAmount, entryLabel, isPostableDraft, selectionCounted, type GlEntry } from "@/lib/gl-entries";
import { formatNumber } from "@/lib/locale-format";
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
  const canPost = !!access?.roles.some((r) => r === "admin" || r === "accountant");
  const reversible = docs.filter((e) => e.source === "manual" && e.status === "posted");
  const drafts = docs.filter(isPostableDraft);
  const pending = sel.chosen.filter((e) => e.status === "pending");
  const debit = docs.reduce((t, e) => t + entryAmount(e, "debit"), 0);
  const credit = docs.reduce((t, e) => t + entryAmount(e, "credit"), 0);
  const dates = docs.map((e) => e.entry_date).sort();

  const postDrafts = async () => {
    const total = fmt(drafts.reduce((t, e) => t + entryAmount(e, "debit"), 0));
    if (!(await appConfirm(tr("gl:entries.confirm_post", { count: drafts.length, total, currency })))) return;
    post.mutate(drafts.map((e) => e.id), { onSuccess: (rows) => {
      onRefusals(rows.filter((r) => r.outcome === "refused"));
      // Les écritures refusées restent cochées, avec leur motif.
      sel.setAll(rows.filter((r) => r.outcome !== "refused").map((r) => r.entry_id), false);
    } });
  };

  return (
    <BulkBar count={sel.chosen.length} onClear={sel.clear} testId="bulk-bar-gl">
      <span className="text-muted-foreground tabular-nums">{fmt(debit)} {currency}</span>
      {pending.length > 0 && <GlTransferSelection entries={pending} label={tr("gl:entries.transfer_selection", { count: pending.length })} onDone={sel.clear} />}
      {canPost && <BulkButton count={drafts.length} label={tr("gl:entries.post_drafts")} disabled={post.isPending} onClick={() => void postDrafts()} />}
      <DocumentPrintButtons testId="gl-bulk-print" build={() => ({
        title: tr("gl:transactions.brouillard_des_ecritures"), fileName: `brouillard-${new Date().toISOString().slice(0, 10)}`, amountInWords: false,
        subtitle: tr("gl:transactions.length_piece_s_montants_en_currency", { length: docs.length, currency }), currency, orientation: "landscape",
        draft: docs.some((e) => e.status === "draft"),
        header: [[tr("gl:transactions.pieces"), String(docs.length)], [tr("gl:transactions.du"), dates[0] ? dateFr(dates[0]) : "—"],
          [tr("gl:transactions.au"), dates.length ? dateFr(dates.at(-1)!) : "—"], [tr("gl:transactions.journaux"), [...new Set(docs.map((e) => e.journal_code ?? "—"))].join(", ")]],
        columns: [{ label: tr("gl:transactions.piece") }, { label: tr("gl:transactions.date") }, { label: tr("gl:transactions.journal") }, { label: tr("gl:transactions.compte") }, { label: tr("gl:transactions.intitule") }, { label: tr("gl:transactions.libelle") },
          { label: tr("gl:transactions.debit"), align: "right" }, { label: tr("gl:transactions.credit"), align: "right" }],
        rows: [...docs].sort((a, b) => (a.piece_number ?? "").localeCompare(b.piece_number ?? "")).flatMap((e) => e.lines.map((l) => [
          entryLabel(e), dateFr(e.entry_date), e.journal_code ?? "", l.account?.code ?? "", l.account?.name ?? "", l.description ?? e.description ?? "",
          Number(l.debit) ? fmt(Number(l.debit)) : "", Number(l.credit) ? fmt(Number(l.credit)) : ""])),
        footer: [[tr("gl:transactions.total_debit"), fmt(debit)], [tr("gl:transactions.total_credit"), fmt(credit)], [tr("gl:transactions.ecart"), fmt(debit - credit), true]],
        signatures: printSignatures(settings, "entry"),
      })} />
      {canReverse && <BulkButton count={reversible.length} label={tr("gl:transactions.contre_passer")} danger disabled={bulk.isPending}
        onClick={async () => {
          const reason = (await appPrompt(tr("gl:transactions.motif_de_la_contre_passation_de_length", { length: reversible.length })))?.trim();
          if (!reason) return;
          const today = new Date().toISOString().slice(0, 10);
          bulk.mutate({ ids: reversible.map((e) => e.id), done: tr("gl:transactions.ecriture_s_contre_passee_s"), invalidate: REFRESH,
            run: async (id) => {
              if (isApiEnabled()) { await apiPost(`/api/v1/gl/journal-entries/${id}/reverse`, { reverse_date: today, reason }); return; }
              check(await (supabase as any).rpc("reverse_journal_entry", { _entry_id: id, _reverse_date: today, _reason: reason }));
            } }, { onSuccess: sel.clear });
        }} />}
    </BulkBar>
  );
}
