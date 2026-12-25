import { GlLettering } from "@/components/GlLettering";
import { GlRecurring } from "@/components/GlRecurring";
import { GlEntryImport } from "@/components/GlEntryImport";
import { GlApprovalQueue } from "@/components/GlApprovalQueue";
import { useJournalEntries } from "@/hooks/use-journal-data";
import { approvalQueue } from "@/lib/gl-approval";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { appPrompt } from "@/lib/app-dialogs";
import { Table } from "@/components/ui/table";
import { PageHeader } from "@/components/PageHeader";
import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { BulkBar, BulkButton, SelectAllHead, SelectCell, check, useBulkRun, useSelection, type Selection } from "@/components/BulkSelection";
import { ExportMenu } from "@/components/ExportMenu";
import { exportTable, type ExportFormat } from "@/lib/table-export";
import { useQuery } from "@tanstack/react-query";
import { BookOpen, ClipboardCheck, Download, FileText, Layers, Link2, Loader2, RefreshCcw, Repeat, RotateCcw, Search, Upload } from "lucide-react";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { StatusBadge } from "@/components/StatusBadge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DocumentDetail, DocumentPrintButtons, documentFileName } from "@/components/DocumentDetail";
import { EntryMaintenanceOrders } from "@/components/MaintenanceGlConcordance";
import { supabase } from "@/integrations/supabase/client";
import { useTenantId } from "@/hooks/use-tenant";
import { useMyAccess } from "@/hooks/use-my-access";
import { isApiEnabled } from "@/api/client";
import { exportToCSV } from "@/lib/csv-export";
import { cn } from "@/lib/utils";
import { apiGet, apiPost } from "@/api/client";
import { journalLabel, sourceLabel, statusLabel } from "@/lib/gl-labels";
import { useAccountingJournals } from "@/hooks/use-accounting-journals";
import { useGlDocumentSettings } from "@/hooks/use-gl-books";
import { printSignatures } from "@/lib/gl-books";
import { dateFr } from "@/lib/document-pdf";
import { useTenantCurrency } from "@/hooks/use-tenant-currency";
import { GLBatchHistoryLive } from "@/hooks/use-gl-batches";
import { bookedEntries, lotSummary } from "@/lib/gl-lots";
import { GlTransferOrigins } from "@/components/GlTransferOrigins";

import { tr } from "@/i18n";
import { formatNumber } from "@/lib/locale-format";
import { useTranslation } from "react-i18next";
import { lazyValue } from "@/i18n/lazy-value";
/*
 * Grand livre → Transactions : les écritures RÉELLES, telles que comptabilisées (V38 : journal,
 * numéro de pièce, lot). Trois vues : écritures des livres auxiliaires (ventes, achats, banque,
 * paie, stock…), écritures manuelles, contre-passations. Clic sur une écriture : ses lignes
 * (compte, libellé, débit, crédit), à exporter ou imprimer. Remplace trois tableaux de démonstration.
 */

type Line = { debit: number; credit: number; description: string | null; account: { code: string; name: string } | null };
type Entry = {
  id: string; entry_number: string; piece_number: string | null; journal_code: string | null; entry_date: string;
  description: string | null; source: string; status: string; batch: { batch_number: string } | null; lines: Line[];
  /** Lot de saisie de la facture client d'origine (V492). */
  ar_invoices?: { entry_batch: { id: string; batch_number: string } | null }[] | null;
};

const tabs = lazyValue(() => ([
  { id: "auto", label: tr("gl:transactions.livres_auxiliaires"), icon: RefreshCcw },
  { id: "lots", label: tr("gl:transactions.lots"), icon: Layers },
  { id: "manual", label: tr("gl:transactions.ecritures_manuelles"), icon: FileText },
  { id: "approval", label: tr("gl:transactions.a_approuver"), icon: ClipboardCheck },
  { id: "reversal", label: tr("gl:transactions.contre_passations"), icon: RotateCcw },
  { id: "lettering", label: tr("gl:transactions.lettrage"), icon: Link2 },
  { id: "recurring", label: tr("gl:transactions.abonnements_et_extournes"), icon: Repeat },
  { id: "import", label: tr("gl:transactions.import_d_ecritures"), icon: Upload },
] as const));
/** Onglets à contenu propre : ils n'utilisent pas la liste commune des écritures. */
const TOOL_TABS: readonly string[] = ["lots", "approval", "lettering", "recurring", "import"];

const fmt = (n: number) => formatNumber(n, { maximumFractionDigits: 2 });
const sum = (e: Entry, k: "debit" | "credit") => e.lines.reduce((s, l) => s + Number(l[k]), 0);

function useGLEntries() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["gl-transactions", tenantId],
    enabled: !!tenantId,
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<Entry[]>("/api/v1/gl/transactions");
      const all: Entry[] = [];
      // Toutes les pages : aucune écriture tronquée (la liste sert aussi à l'export).
      for (let from = 0; ; from += 1000) {
        const { data, error } = await (supabase as any).from("journal_entries")
          .select("id, entry_number, piece_number, journal_code, entry_date, description, source, status,"
            + " batch:journal_batches(batch_number), ar_invoices(entry_batch:ar_invoice_batches(id, batch_number)), lines:journal_lines(debit, credit, description, account:gl_accounts(code, name))")
          .eq("tenant_id", tenantId)
          .order("entry_date", { ascending: false }).order("piece_number", { ascending: false })
          .range(from, from + 999);
        if (error) throw error;
        all.push(...(data ?? []));
        if (!data || data.length < 1000) break;
      }
      return all;
    },
  });
}

const entryId = (e: Entry) => e.id;
const entryBatch = (e: Entry) => e.ar_invoices?.[0]?.entry_batch ?? null;

/* ──────── ACTIONS GROUPÉES (écritures) ──────── */
// Impression des pièces choisies en un seul brouillard ; contre-passation des seules écritures manuelles
// comptabilisées (une écriture issue d'un livre auxiliaire s'annule par sa pièce : avoir, annulation de règlement…).
function GLBulkBar({ sel }: { sel: Selection<Entry> }) {
  const bulk = useBulkRun();
  const currency = useTenantCurrency();
  const { data: settings } = useGlDocumentSettings();
  const docs = sel.chosen;
  const { data: access } = useMyAccess();
  const canReverse = !!access?.permissions.includes("accounting.reverse_entry");
  const reversibles = docs.filter((e) => e.source === "manual" && e.status === "posted").map((e) => e.id);
  const debit = docs.reduce((t, e) => t + sum(e, "debit"), 0);
  const credit = docs.reduce((t, e) => t + sum(e, "credit"), 0);
  return (
    <BulkBar count={docs.length} onClear={sel.clear} testId="bulk-bar-gl">
      <DocumentPrintButtons testId="gl-bulk-print" build={() => ({
        title: tr("gl:transactions.brouillard_des_ecritures"), fileName: `brouillard-${new Date().toISOString().slice(0, 10)}`, amountInWords: false,
        subtitle: tr("gl:transactions.length_piece_s_montants_en_currency", { length: docs.length, currency: currency }), currency, orientation: "landscape",
        draft: docs.some((e) => e.status === "draft"),
        header: [[tr("gl:transactions.pieces"), String(docs.length)], [tr("gl:transactions.du"), docs.map((e) => e.entry_date).sort()[0] ?? "—"],
          [tr("gl:transactions.au"), docs.map((e) => e.entry_date).sort().at(-1) ?? "—"], [tr("gl:transactions.journaux"), [...new Set(docs.map((e) => e.journal_code ?? "—"))].join(", ")]],
        columns: [{ label: tr("gl:transactions.piece") }, { label: tr("gl:transactions.date") }, { label: tr("gl:transactions.journal") }, { label: tr("gl:transactions.compte") }, { label: tr("gl:transactions.intitule") }, { label: tr("gl:transactions.libelle") },
          { label: tr("gl:transactions.debit"), align: "right" }, { label: tr("gl:transactions.credit"), align: "right" }],
        rows: [...docs].sort((a, b) => (a.piece_number ?? "").localeCompare(b.piece_number ?? "")).flatMap((e) => e.lines.map((l) => [
          e.piece_number ?? e.entry_number, e.entry_date, e.journal_code ?? "", l.account?.code ?? "", l.account?.name ?? "", l.description ?? e.description ?? "",
          Number(l.debit) ? fmt(Number(l.debit)) : "", Number(l.credit) ? fmt(Number(l.credit)) : ""])),
        footer: [[tr("gl:transactions.total_debit"), fmt(debit)], [tr("gl:transactions.total_credit"), fmt(credit)], [tr("gl:transactions.ecart"), fmt(debit - credit), true]],
        signatures: printSignatures(settings, "entry"),
      })} />
      {canReverse && <BulkButton count={reversibles.length} label={tr("gl:transactions.contre_passer")} danger disabled={bulk.isPending}
        onClick={async () => {
          const r = (await appPrompt(tr("gl:transactions.motif_de_la_contre_passation_de_length", { length: reversibles.length })));
          if (r && r.trim()) bulk.mutate({ ids: reversibles, done: tr("gl:transactions.ecriture_s_contre_passee_s"),
            invalidate: ["gl-transactions", "journal-entries", "gl-trial-balance", "account-balances"],
            run: async (id) => { if (isApiEnabled()) { await apiPost(`/api/v1/gl/journal-entries/${id}/reverse`, { reverse_date: new Date().toISOString().slice(0, 10), reason: r.trim() }); return; }
              check(await (supabase as any).rpc("reverse_journal_entry", { _entry_id: id, _reverse_date: new Date().toISOString().slice(0, 10), _reason: r.trim() })); } },
            { onSuccess: sel.clear });
        }} />}
    </BulkBar>
  );
}

function EntryDialog({ entry, onClose }: { entry: Entry | null; onClose: () => void }) {
  const currency = useTenantCurrency();
  const { data: journals = [] } = useAccountingJournals();
  const { data: settings } = useGlDocumentSettings();
  if (!entry) return null;
  const title = tr("gl:transactions.ecriture_v0", { v0: entry.piece_number ?? entry.entry_number });
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-3xl">
        <DialogHeader><DialogTitle className="text-sm">{title}</DialogTitle></DialogHeader>
        <EntryMaintenanceOrders entryId={entry.id} />
        <DocumentDetail
          title={title} fileName={documentFileName(title)} print={{ amountInWords: false, currency, subtitle: tr("gl:transactions.montants_en_currency", { currency: currency }), draft: entry.status === "draft", signatures: printSignatures(settings, "entry") }}
          attachments={{ docType: "journal_entry", docId: entry.id }}
          header={[
            [tr("gl:transactions.journal"), journalLabel(entry.journal_code, journals)],
            [tr("gl:transactions.date"), entry.entry_date], [tr("gl:transactions.origine"), sourceLabel(entry.source)],
            [tr("gl:transactions.statut"), statusLabel(entry.status)], [tr("gl:transactions.lot"), entry.batch?.batch_number ?? "—"],
            ...(entryBatch(entry) ? [[tr("gl:transactions.lot_saisie"), entryBatch(entry)!.batch_number] as [string, string]] : []),
            [tr("gl:transactions.libelle"), entry.description ?? "—"],
          ]}
          columns={[{ label: tr("gl:transactions.compte") }, { label: tr("gl:transactions.intitule") }, { label: tr("gl:transactions.libelle") }, { label: tr("gl:transactions.debit"), align: "right" }, { label: tr("gl:transactions.credit"), align: "right" }]}
          rows={entry.lines.map((l) => [l.account?.code ?? "—", l.account?.name ?? "", l.description ?? "",
            Number(l.debit) ? fmt(Number(l.debit)) : "", Number(l.credit) ? fmt(Number(l.credit)) : ""])}
          footer={[[tr("gl:transactions.total_debit"), fmt(sum(entry, "debit"))], [tr("gl:transactions.total_credit"), fmt(sum(entry, "credit"))],
            [tr("gl:transactions.ecart"), fmt(sum(entry, "debit") - sum(entry, "credit")), true]]}
        />
        {entryBatch(entry) && <Link className="text-sm text-primary underline-offset-2 hover:underline" to={`/receivables/transactions?tab=batches&batch=${entryBatch(entry)!.id}`}>{tr("gl:transactions.lot_saisie")} {entryBatch(entry)!.batch_number}</Link>}
        <GlTransferOrigins entryId={entry.id} />
      </DialogContent>
    </Dialog>
  );
}

export default function GLTransactions() {
  // Charge le catalogue du grand livre (suspend jusqu'au chargement) et rerend la page au changement de langue.
  useTranslation("gl");
  const currency = useTenantCurrency();
  const { data: settings } = useGlDocumentSettings();
  const { data: journals = [] } = useAccountingJournals();
  const [params, setParams] = useSearchParams();
  const asked = params.get("tab");
  const activeTab: (typeof tabs)[number]["id"] = tabs.some((t) => t.id === asked) ? (asked as (typeof tabs)[number]["id"]) : "auto";
  const setActiveTab = (id: string) => setParams((p) => { const n = new URLSearchParams(p); n.set("tab", id); n.delete("lot"); return n; }, { replace: true });
  const [search, setSearch] = useState("");
  const [journal, setJournal] = useState("");
  const [period, setPeriod] = useState("");
  const [selected, setSelected] = useState<Entry | null>(null);
  const { data: entries = [], isLoading, error } = useGLEntries();
  const { data: withApproval = [] } = useJournalEntries();
  const toApprove = useMemo(() => approvalQueue(withApproval, "submitted").length, [withApproval]);
  // Lot ouvert depuis une liste de lots : /journal/transactions?lot=LOT-VT-2026-12. Toutes ses écritures, quelle que
  // soit leur origine (un lot OD mêle auxiliaires, écritures manuelles et contre-passations).
  const askedLot = params.get("lot");
  const closeLot = () => setParams((p) => { const n = new URLSearchParams(p); n.delete("lot"); return n; }, { replace: true });
  const lotEntry = askedLot ? entries.find((e) => e.batch?.batch_number === askedLot) : undefined;
  // Lien direct vers une pièce (forage des états, V367) : /journal/transactions?entry=<id>.
  const askedEntry = params.get("entry");
  useEffect(() => {
    if (!askedEntry || isLoading) return;
    const found = entries.find((e) => e.id === askedEntry);
    if (found) setSelected(found);
  }, [askedEntry, entries, isLoading]);
  const closeEntry = () => {
    setSelected(null);
    if (askedEntry) setParams((p) => { const n = new URLSearchParams(p); n.delete("entry"); return n; }, { replace: true });
  };

  const inTab = (e: Entry) => askedLot ? e.batch?.batch_number === askedLot : activeTab === "manual" ? e.source === "manual"
    : activeTab === "reversal" ? e.source === "reversal" : !["manual", "reversal"].includes(e.source);
  const rows = useMemo(() => entries.filter((e) => inTab(e)
    && (!journal || e.journal_code === journal)
    && (!period || e.entry_date.startsWith(period))
    && (!search || `${e.piece_number ?? ""} ${e.entry_number} ${e.description ?? ""} ${sourceLabel(e.source)}`.toLowerCase().includes(search.toLowerCase()))),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [entries, activeTab, askedLot, journal, period, search]);
  const lot = useMemo(() => askedLot ? lotSummary(entries.filter((e) => e.batch?.batch_number === askedLot)) : null, [entries, askedLot]);
  // La liste montre une écriture regroupée ET ses origines, et celles en attente : l'édition ne garde que les écritures des livres, comptées une fois.
  const printable = useMemo(() => bookedEntries(rows), [rows]);
  const sel = useSelection<Entry>(rows, entryId);
  const counts = useMemo(() => Object.fromEntries(tabs.map((t) => [t.id, entries.filter((e) =>
    t.id === "manual" ? e.source === "manual" : t.id === "reversal" ? e.source === "reversal" : !["manual", "reversal"].includes(e.source)).length])), [entries]);

  const exporter = (f: ExportFormat = "csv") => exportTable(f, rows.map((e) => ({
    piece: e.piece_number ?? e.entry_number, date: e.entry_date, journal: e.journal_code ?? "", origine: sourceLabel(e.source),
    libelle: e.description ?? "", debit: sum(e, "debit"), credit: sum(e, "credit"), statut: statusLabel(e.status), lot: e.batch?.batch_number ?? "",
  })), [{ key: "piece", header: tr("gl:transactions.n_piece") }, { key: "date", header: tr("gl:transactions.date") }, { key: "journal", header: tr("gl:transactions.journal") },
    { key: "origine", header: tr("gl:transactions.origine") }, { key: "libelle", header: tr("gl:transactions.libelle") }, { key: "debit", header: tr("gl:transactions.debit") },
    { key: "credit", header: tr("gl:transactions.credit") }, { key: "statut", header: tr("gl:transactions.statut") }, { key: "lot", header: tr("gl:transactions.lot") }], "ecritures-grand-livre");

  return (
    <PageShell>
      <Breadcrumb items={[{ label: tr("gl:transactions.finance") }, { label: tr("gl:transactions.grand_livre"), href: "/journal" }, { label: tr("gl:transactions.transactions") }]} />
      <PageHeader title={tr("gl:transactions.transactions_du_grand_livre")} />
      <GuidanceBanner title={tr("gl:transactions.transactions_du_grand_livre")}
        description={tr("gl:transactions.ecritures_comptabilisees_depuis_les_livres_auxil")} />

      {(
        <Tabs value={activeTab} onValueChange={(value) => setActiveTab(value as typeof activeTab)} className="min-w-0">
          <TabsList aria-label={tr("gl:transactions.origines_des_ecritures")} className="max-w-full overflow-x-auto">
            {tabs.map((t) => (
              <TabsTrigger value={t.id} key={t.id}
                className={cn("flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 transition-colors",
                  activeTab === t.id ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground")}>
                <t.icon className="w-3.5 h-3.5" />{t.label} {!TOOL_TABS.includes(t.id) && <span className="text-muted-foreground">({counts[t.id] ?? 0})</span>}
                {t.id === "approval" && toApprove > 0 && <span className="text-muted-foreground" data-testid="gl-approval-count">({toApprove})</span>}
              </TabsTrigger>
            ))}
          </TabsList>
          <TabsContent value="lots" className="mt-3">{activeTab === "lots" && <GLBatchHistoryLive module="GL" />}</TabsContent>
          <TabsContent value="approval" className="mt-3">{activeTab === "approval" && <GlApprovalQueue />}</TabsContent>
          <TabsContent value="lettering" className="mt-3">{activeTab === "lettering" && <GlLettering />}</TabsContent>
          <TabsContent value="recurring" className="mt-3">{activeTab === "recurring" && <GlRecurring />}</TabsContent>
          <TabsContent value="import" className="mt-3">{activeTab === "import" && <GlEntryImport />}</TabsContent>
          {!TOOL_TABS.includes(activeTab) && <TabsContent value={activeTab} className="space-y-3">
          {lot && !isLoading && !error && <div role="status" data-testid="gl-lot-banner" className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border border-border bg-muted/30 px-3 py-2 text-sm">
            <span className="font-mono font-medium text-foreground">{askedLot}</span>
            {lotEntry && <span>{tr("gl:transactions.lot_identity", { journal: journalLabel(lotEntry.journal_code ?? "", journals), period: lotEntry.entry_date.slice(0, 7) })}</span>}
            <span>{tr("gl:transactions.lot_booked", { count: lot.booked, amount: fmt(lot.debit), currency })}</span>
            {lot.pending > 0 && <span className="text-warning">{tr("gl:transactions.lot_pending", { count: lot.pending, amount: fmt(lot.pendingDebit), currency })}</span>}
            <Button type="button" variant="outline" size="sm" className="ml-auto" onClick={() => setActiveTab("lots")}>{tr("gl:transactions.lot_back")}</Button>
            <Button type="button" variant="outline" size="sm" onClick={closeLot}>{tr("gl:transactions.lot_close")}</Button>
          </div>}
          <div className="flex flex-wrap items-center gap-2 mt-3">
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-2 top-2 text-muted-foreground" />
              <Input aria-label={tr("gl:transactions.rechercher_une_ecriture")} className="h-8 pl-7 text-xs w-64" placeholder={tr("gl:transactions.piece_libelle_origine")} value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
            <select aria-label={tr("gl:transactions.journal")} className="h-8 px-2 rounded-md border border-input bg-background text-xs" value={journal} onChange={(e) => setJournal(e.target.value)}>
              <option value="">{tr("gl:transactions.tous_les_journaux")}</option>
              {journals.map((j) => <option key={j.code} value={j.code}>{j.code} — {j.label}</option>)}
            </select>
            <Input aria-label={tr("gl:transactions.periode")} type="month" className="h-8 text-xs w-40" value={period} onChange={(e) => setPeriod(e.target.value)} />
            <DocumentPrintButtons testId="gl-journal-print" disabled={printable.length === 0} build={() => {
              const docs = [...printable].sort((a, b) => a.entry_date.localeCompare(b.entry_date) || (a.piece_number ?? "").localeCompare(b.piece_number ?? ""));
              const debit = docs.reduce((t, e) => t + sum(e, "debit"), 0);
              const credit = docs.reduce((t, e) => t + sum(e, "credit"), 0);
              const titre = journal ? tr("gl:transactions.journal_v0", { v0: journalLabel(journal, journals) }) : tr("gl:transactions.livre_journal");
              return {
                title: titre, fileName: `journal-${journal || "general"}-${period || "toutes-periodes"}`, currency, amountInWords: false, orientation: "landscape",
                subtitle: tr("gl:transactions.v0_length_piece_s_montants_en_currency", { v0: period ? `Période ${period}` : "Toutes périodes", length: docs.length, currency: currency }),
                draft: docs.some((e) => e.status === "draft"),
                header: [[tr("gl:transactions.journal"), journal ? journalLabel(journal, journals) : tr("gl:transactions.tous_les_journaux")], [tr("gl:transactions.periode"), period || tr("gl:transactions.toutes")],
                  [tr("gl:transactions.du"), dateFr(docs[0]?.entry_date ?? "") || "—"], [tr("gl:transactions.au"), dateFr(docs.at(-1)?.entry_date ?? "") || "—"]],
                columns: [{ label: tr("gl:transactions.date") }, { label: tr("gl:transactions.piece") }, { label: tr("gl:transactions.jl") }, { label: tr("gl:transactions.compte") }, { label: tr("gl:transactions.libelle") },
                  { label: tr("gl:transactions.debit"), align: "right" }, { label: tr("gl:transactions.credit"), align: "right" }],
                rows: docs.flatMap((e) => e.lines.map((l) => [e.entry_date, e.piece_number ?? e.entry_number, e.journal_code ?? "",
                  `${l.account?.code ?? ""} ${l.account?.name ?? ""}`.trim(), l.description ?? e.description ?? "",
                  Number(l.debit) ? fmt(Number(l.debit)) : "", Number(l.credit) ? fmt(Number(l.credit)) : ""])),
                footer: [[tr("gl:transactions.total_debit"), fmt(debit)], [tr("gl:transactions.total_credit"), fmt(credit)], [tr("gl:transactions.ecart"), fmt(debit - credit), true]],
                signatures: printSignatures(settings, "entry"),
              };
            }} />
            <ExportMenu variant="outline" size="sm" className="h-8 text-xs gap-1 ml-auto" data-testid="btn-export-csv" onPick={(f) => void exporter(f)}>
              <Download className="w-3.5 h-3.5" /> {tr("gl:transactions.exporter")}
            </ExportMenu>
          </div>
          <div className="mt-3 rounded-md border border-border overflow-x-auto">
            <GLBulkBar sel={sel} />
            <Table aria-label={tr("gl:transactions.ecritures_du_grand_livre")} className="w-full text-xs">
              <thead className="bg-muted/30 text-muted-foreground">
                <tr>
                  <SelectAllHead sel={sel} pageIds={rows.map((e) => e.id)} label={tr("gl:transactions.selectionner_toutes_les_ecritures")} />
                  <th className="p-2 text-left">{tr("gl:transactions.n_piece")}</th><th className="p-2 text-left">{tr("gl:transactions.date")}</th><th className="p-2 text-left">{tr("gl:transactions.journal")}</th>
                  <th className="p-2 text-left">{tr("gl:transactions.origine")}</th><th className="p-2 text-left">{tr("gl:transactions.libelle")}</th>
                  <th className="p-2 text-right">{tr("gl:transactions.debit")}</th><th className="p-2 text-right">{tr("gl:transactions.credit")}</th><th className="p-2 text-left">{tr("gl:transactions.statut")}</th><th className="p-2 text-left">{tr("gl:transactions.lot")}</th>
                </tr>
              </thead>
              <tbody>
                {isLoading ? (
                  <tr><td colSpan={10} className="p-6 text-center"><Loader2 className="w-4 h-4 animate-spin inline" /></td></tr>
                ) : error ? (
                  <tr><td colSpan={10} className="p-6 text-center text-destructive">{(error as Error).message}</td></tr>
                ) : rows.length === 0 ? (
                  <tr><td colSpan={10} className="p-6 text-center text-muted-foreground"><BookOpen className="w-4 h-4 inline mr-1" />{tr("gl:transactions.aucune_ecriture_pour_ces_criteres")}</td></tr>
                ) : rows.map((e) => (
                  <tr key={e.id} data-testid="gl-entry-row" className="border-t border-border cursor-pointer hover:bg-muted/40" onClick={() => setSelected(e)}>
                    <SelectCell sel={sel} id={e.id} label={tr("gl:transactions.selectionner_v0", { v0: e.piece_number ?? e.entry_number })} />
                    <td className="p-2 font-mono text-primary"><Button type="button" variant="link" className="h-auto min-h-11 max-w-full justify-start whitespace-normal p-0 text-left md:min-h-0 md:whitespace-nowrap" onClick={(event) => { event.stopPropagation(); setSelected(e); }}>{e.piece_number ?? e.entry_number}</Button></td>
                    <td className="p-2 tabular-nums">{e.entry_date}</td>
                    <td className="p-2">{e.journal_code ?? "—"}</td>
                    <td className="p-2">{sourceLabel(e.source)}</td>
                    <td className="p-2 truncate max-w-[22rem]">{e.description}</td>
                    <td className="p-2 text-right tabular-nums">{fmt(sum(e, "debit"))}</td>
                    <td className="p-2 text-right tabular-nums">{fmt(sum(e, "credit"))}</td>
                    <td className="p-2"><StatusBadge status={e.status === "posted" ? "success" : e.status === "reversed" ? "warning" : "info"} label={statusLabel(e.status)} /></td>
                    <td className="p-2 font-mono">{e.batch ? <Link className="inline-flex min-h-11 items-center whitespace-nowrap text-primary underline-offset-2 hover:underline md:min-h-0" aria-label={tr("gl:batches.open_batch", { batch: e.batch.batch_number })}
                      to={`/journal/transactions?lot=${encodeURIComponent(e.batch.batch_number)}`} onClick={(event) => event.stopPropagation()}>{e.batch.batch_number}</Link> : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </div>
        </TabsContent>}</Tabs>
      )}
      <EntryDialog entry={selected} onClose={closeEntry} />
    </PageShell>
  );
}
