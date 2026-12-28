import { GlLettering } from "@/components/GlLettering";
import { GlRecurring } from "@/components/GlRecurring";
import { GlEntryImport } from "@/components/GlEntryImport";
import { GlApprovalQueue } from "@/components/GlApprovalQueue";
import { EntryScopeNotice } from "@/components/GlEntryScope";
import { useGLEntries, useGlEntrySummary, useServerSearch } from "@/hooks/use-gl-entry-list";
import { isMonth, isTruncated, mergeEntries, monthBounds, scopeFromUrl, summaryTotal, tabCounts, tabOf, toApproveCount } from "@/lib/gl-entry-scope";
import { toast } from "sonner";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { PageHeader } from "@/components/PageHeader";
import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ExportMenu } from "@/components/ExportMenu";
import { exportTable, type ExportFormat } from "@/lib/table-export";
import { BookOpen, ClipboardCheck, Download, FileText, Layers, Link2, Loader2, PenLine, RefreshCcw, Repeat, RotateCcw, Search, Upload } from "lucide-react";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { SidePanelContent } from "@/components/ui/side-panel";
import { DocumentDetail, DocumentPrintButtons, documentFileName } from "@/components/DocumentDetail";
import { EntryMaintenanceOrders } from "@/components/MaintenanceGlConcordance";
import { cn } from "@/lib/utils";
import { journalLabel, sourceLabel, statusLabel } from "@/lib/gl-labels";
import { useAccountingJournals } from "@/hooks/use-accounting-journals";
import { useGlDocumentSettings } from "@/hooks/use-gl-books";
import { printSignatures } from "@/lib/gl-books";
import { dateFr } from "@/lib/document-pdf";
import { useTenantCurrency } from "@/hooks/use-tenant-currency";
import { GLBatchHistoryLive, useGLBatches } from "@/hooks/use-gl-batches";
import { bookedEntries, lotSummary } from "@/lib/gl-lots";
import { GlTransferOrigins } from "@/components/GlTransferOrigins";
import { DraftEntryActions } from "@/components/DraftEntryActions";
import { GlEntryBatches } from "@/components/GlEntryBatches";
import { entryBatchPath } from "@/lib/gl-entry-batches";
import { GlEntryList, GlLotLines } from "@/components/GlEntryList";
import { GlTransferSelection } from "@/components/GlTransferSelection";
import { entryAmount, type GlEntry } from "@/lib/gl-entries";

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

const tabs = lazyValue(() => ([
  { id: "auto", label: tr("gl:transactions.livres_auxiliaires"), icon: RefreshCcw },
  { id: "lots", label: tr("gl:transactions.lots"), icon: Layers },
  { id: "entry-batches", label: tr("gl:entry_batches.tab"), icon: PenLine },
  { id: "manual", label: tr("gl:transactions.ecritures_manuelles"), icon: FileText },
  { id: "approval", label: tr("gl:transactions.a_approuver"), icon: ClipboardCheck },
  { id: "reversal", label: tr("gl:transactions.contre_passations"), icon: RotateCcw },
  { id: "lettering", label: tr("gl:transactions.lettrage"), icon: Link2 },
  { id: "recurring", label: tr("gl:transactions.abonnements_et_extournes"), icon: Repeat },
  { id: "import", label: tr("gl:transactions.import_d_ecritures"), icon: Upload },
] as const));
/** Onglets à contenu propre : ils n'utilisent pas la liste commune des écritures. */
const TOOL_TABS: readonly string[] = ["lots", "entry-batches", "approval", "lettering", "recurring", "import"];

const LOT_VIEWS = [["entries", FileText, "gl:entries.view_entries"], ["lines", BookOpen, "gl:entries.view_lines"]] as const;
const fmt = (n: number) => formatNumber(n, { maximumFractionDigits: 2 });
const sum = entryAmount;

/** Lot où la pièce a été saisie : facture client (V492), facture fournisseur (V513) ou écriture manuelle (V495). */
const entryBatch = (e: GlEntry) => {
  const ar = e.ar_invoices?.[0]?.entry_batch;
  if (ar) return { ...ar, to: `/receivables/transactions?tab=batches&batch=${ar.id}` };
  const ap = e.ap_invoices?.[0]?.entry_batch;
  if (ap) return { ...ap, to: `/payables/transactions?tab=batches&batch=${ap.id}` };
  return e.entry_batch ? { ...e.entry_batch, to: entryBatchPath(e.entry_batch.id) } : null;
};

function EntryDialog({ entry, onClose }: { entry: GlEntry | null; onClose: () => void }) {
  const currency = useTenantCurrency();
  const { data: journals = [] } = useAccountingJournals();
  const { data: settings } = useGlDocumentSettings();
  if (!entry) return null;
  const title = tr("gl:transactions.ecriture_v0", { v0: entry.piece_number ?? entry.entry_number });
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <SidePanelContent size="document" readOnly>
        <DialogHeader><DialogTitle className="text-sm">{title}</DialogTitle></DialogHeader>
        <DraftEntryActions entry={entry} onLeave={onClose} />
        <EntryMaintenanceOrders entryId={entry.id} />
        <DocumentDetail
          title={title} fileName={documentFileName(title)} print={{ amountInWords: false, currency, subtitle: tr("gl:transactions.montants_en_currency", { currency: currency }), draft: entry.status === "draft", signatures: printSignatures(settings, "entry") }}
          attachments={{ docType: "journal_entry", docId: entry.id }}
          header={[
            [tr("gl:transactions.journal"), journalLabel(entry.journal_code, journals)],
            [tr("gl:transactions.date"), dateFr(entry.entry_date)], [tr("gl:transactions.origine"), sourceLabel(entry.source)],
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
        {entryBatch(entry) && <Link className="text-sm text-primary underline-offset-2 hover:underline" onClick={onClose} to={entryBatch(entry)!.to}>{tr("gl:transactions.lot_saisie")} {entryBatch(entry)!.batch_number}</Link>}
        <GlTransferOrigins entryId={entry.id} />
      </SidePanelContent>
    </Dialog>
  );
}

export default function GLTransactions() {
  // Charge le catalogue du grand livre (suspend jusqu'au chargement) et rerend la page au changement de langue.
  useTranslation(["gl", "documents", "maintenance"]);
  const currency = useTenantCurrency();
  const { data: settings } = useGlDocumentSettings();
  const { data: journals = [] } = useAccountingJournals();
  const [params, setParams] = useSearchParams();
  const asked = params.get("tab");
  const activeTab: (typeof tabs)[number]["id"] = tabs.some((t) => t.id === asked) ? (asked as (typeof tabs)[number]["id"]) : "auto";
  const setActiveTab = (id: string) => setParams((p) => { const n = new URLSearchParams(p); n.set("tab", id); n.delete("lot"); n.delete("batch"); return n; }, { replace: true });
  const openEntryBatch = (id: string | null) => setParams((p) => { const n = new URLSearchParams(p); if (id) n.set("batch", id); else n.delete("batch"); return n; });
  const [search, setSearch] = useState("");
  const [journal, setJournal] = useState("");
  const [period, setPeriod] = useState("");
  const [view, setView] = useState<"entries" | "lines">("entries");
  const [selected, setSelected] = useState<GlEntry | null>(null);
  // Lot ouvert depuis une liste de lots : /journal/transactions?lot=LOT-VT-2026-12. Toutes ses écritures, quelle que
  // soit leur origine (un lot OD mêle auxiliaires, écritures manuelles et contre-passations).
  const askedLot = params.get("lot");
  // La liste ne charge que ce qu'on regarde : un lot, un mois, sinon les plus récentes et tout ce qui reste à traiter.
  const scope = scopeFromUrl({ tab: activeTab, lot: askedLot, batch: params.get("batch"), period });
  const { data: loaded, isLoading, error } = useGLEntries(scope);
  const truncated = isTruncated(loaded?.length ?? 0, scope);
  const month = isMonth(period) ? monthBounds(period) : null;
  const { data: summary, error: summaryError } = useGlEntrySummary(month);
  // Liste incomplète : la recherche part au serveur, dans la même portée.
  const searchScope = useServerSearch(search, truncated && !TOOL_TABS.includes(activeTab), scope);
  const found = useGLEntries(searchScope ?? undefined, !!searchScope);
  const searchCapped = !!searchScope && isTruncated(found.data?.length ?? 0, searchScope);
  // Seule une recherche complète fait disparaître le caractère partiel de la liste.
  const partial = truncated && !(searchScope && found.data && !searchCapped);
  const entries = useMemo(() => found.data && searchScope ? mergeEntries(loaded ?? [], found.data) : loaded ?? [], [loaded, found.data, searchScope]);
  const toApprove = toApproveCount(summary, entries);
  const closeLot = () => setParams((p) => { const n = new URLSearchParams(p); n.delete("lot"); return n; }, { replace: true });
  const lotEntry = askedLot ? entries.find((e) => e.batch?.batch_number === askedLot) : undefined;
  // Lien direct vers une pièce (forage des états, V367) : /journal/transactions?entry=<id>.
  const askedEntry = params.get("entry");
  // Lue à part : la pièce s'ouvre même si elle est trop ancienne pour la liste.
  const linked = useGLEntries({ entry: askedEntry ?? "" }, !!askedEntry);
  const linkedEntry = askedEntry ? linked.data?.find((e) => e.id === askedEntry) : undefined;
  useEffect(() => { if (linkedEntry) setSelected(linkedEntry); }, [linkedEntry]);
  const closeEntry = () => {
    setSelected(null);
    if (askedEntry) setParams((p) => { const n = new URLSearchParams(p); n.delete("entry"); return n; }, { replace: true });
  };

  const inTab = (e: GlEntry) => askedLot ? e.batch?.batch_number === askedLot : tabOf(e.source) === activeTab;
  const rows = useMemo(() => entries.filter((e) => inTab(e)
    && (!journal || e.journal_code === journal)
    && (!period || e.entry_date.startsWith(period))
    && (!search || `${e.piece_number ?? ""} ${e.entry_number} ${e.description ?? ""} ${sourceLabel(e.source)}`.toLowerCase().includes(search.trim().toLowerCase()))),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [entries, activeTab, askedLot, journal, period, search]);
  // Lot incomplet à l'écran : ses totaux viennent de la base, pas des lignes chargées.
  const { data: lots, error: lotError } = useGLBatches(undefined, !!askedLot && truncated);
  const lot = useMemo(() => {
    if (!askedLot) return null;
    if (!truncated) return lotSummary((loaded ?? []).filter((e) => e.batch?.batch_number === askedLot));
    const b = lots?.find((x) => x.id === askedLot);
    return b ? { booked: b.entries, debit: b.totalDebit, pending: b.pending, pendingDebit: b.pendingDebit ?? 0, drafts: b.drafts } : null;
  }, [loaded, askedLot, truncated, lots]);
  // « Transférer le lot » porte sur tout ce qui attend dans le lot, quels que soient la recherche et les filtres.
  const pendingOfLot = useMemo(() => askedLot ? entries.filter((e) => e.status === "pending" && e.batch?.batch_number === askedLot) : [], [entries, askedLot]);
  // Compteurs de toute la société ; sans eux, ceux d'une liste complète, sinon aucun nombre plutôt qu'un faux.
  const counts: Record<string, number> | null = tabCounts(summary, loaded && !truncated && !scope.period && !scope.lot && !scope.batch ? loaded : null);
  // Le nombre exact d'un lot est dans son bandeau.
  const total = summary && !askedLot ? summaryTotal(summary, !!month, (r) => tabOf(r.source) === activeTab) : null;
  const shownInTab = (loaded ?? []).filter(inTab).length;
  const canPickMonth = !askedLot && !month;
  const notice = !isLoading && !error && truncated && <EntryScopeNotice shown={shownInTab} total={total} currency={currency} canPickMonth={canPickMonth}
    search={searchScope ? { pending: found.isPending, error: found.error as Error | null, found: found.data?.length ?? 0, capped: searchCapped } : null} />;

  // Export : les écritures cochées, sinon toutes les lignes filtrées. Dates AAAA-MM-JJ, lisibles par un tableur.
  const exporter = (f: ExportFormat, list: GlEntry[], chosen: boolean) => {
    if (partial && !chosen) toast.warning(total && canPickMonth ? tr("gl:scope.partial_export", { shown: fmt(shownInTab), total: fmt(total.count) }) : tr("gl:scope.partial_export_unknown"));
    return exportTable(f, list.map((e) => ({
    piece: e.piece_number ?? e.entry_number, date: e.entry_date, journal: e.journal_code ?? "", origine: sourceLabel(e.source),
    libelle: e.description ?? "", debit: sum(e, "debit"), credit: sum(e, "credit"), statut: statusLabel(e.status), lot: e.batch?.batch_number ?? "",
  })), [{ key: "piece", header: tr("gl:transactions.n_piece") }, { key: "date", header: tr("gl:transactions.date") }, { key: "journal", header: tr("gl:transactions.journal") },
    { key: "origine", header: tr("gl:transactions.origine") }, { key: "libelle", header: tr("gl:transactions.libelle") }, { key: "debit", header: tr("gl:transactions.debit") },
    { key: "credit", header: tr("gl:transactions.credit") }, { key: "statut", header: tr("gl:transactions.statut") }, { key: "lot", header: tr("gl:transactions.lot") }], "ecritures-grand-livre");
  };

  // L'édition ne garde que les écritures des livres, comptées une fois : ni celles en attente, ni les origines d'un regroupement.
  const journalPrint = (shown: GlEntry[]) => {
    const list = bookedEntries(shown);
    return <DocumentPrintButtons testId="gl-journal-print" disabled={list.length === 0} build={() => {
      const docs = [...list].sort((a, b) => a.entry_date.localeCompare(b.entry_date) || (a.piece_number ?? "").localeCompare(b.piece_number ?? ""));
      const debit = docs.reduce((t, e) => t + sum(e, "debit"), 0);
      const credit = docs.reduce((t, e) => t + sum(e, "credit"), 0);
      const titre = journal ? tr("gl:transactions.journal_v0", { v0: journalLabel(journal, journals) }) : tr("gl:transactions.livre_journal");
      return {
        title: titre, fileName: `journal-${journal || "general"}-${period || "toutes-periodes"}`, currency, amountInWords: false, orientation: "landscape",
        subtitle: tr("gl:transactions.v0_length_piece_s_montants_en_currency", { v0: period ? tr("gl:transactions.periode_v0", { v0: period }) : tr("gl:transactions.toutes_les_periodes_titre"), length: docs.length, currency: currency }) + (partial ? ` · ${tr("gl:scope.partial_print")}` : ""),
        draft: docs.some((e) => e.status === "draft"),
        header: [[tr("gl:transactions.journal"), journal ? journalLabel(journal, journals) : tr("gl:transactions.tous_les_journaux")], [tr("gl:transactions.periode"), period || tr("gl:transactions.toutes")],
          [tr("gl:transactions.du"), dateFr(docs[0]?.entry_date ?? "") || "—"], [tr("gl:transactions.au"), dateFr(docs.at(-1)?.entry_date ?? "") || "—"]],
        columns: [{ label: tr("gl:transactions.date") }, { label: tr("gl:transactions.piece") }, { label: tr("gl:transactions.jl") }, { label: tr("gl:transactions.compte") }, { label: tr("gl:transactions.libelle") },
          { label: tr("gl:transactions.debit"), align: "right" }, { label: tr("gl:transactions.credit"), align: "right" }],
        rows: docs.flatMap((e) => e.lines.map((l) => [dateFr(e.entry_date), e.piece_number ?? e.entry_number, e.journal_code ?? "",
          `${l.account?.code ?? ""} ${l.account?.name ?? ""}`.trim(), l.description ?? e.description ?? "",
          Number(l.debit) ? fmt(Number(l.debit)) : "", Number(l.credit) ? fmt(Number(l.credit)) : ""])),
        footer: [[tr("gl:transactions.total_debit"), fmt(debit)], [tr("gl:transactions.total_credit"), fmt(credit)], [tr("gl:transactions.ecart"), fmt(debit - credit), true]],
        signatures: printSignatures(settings, "entry"),
      };
    }} />;
  };

  return (
    <PageShell>
      <Breadcrumb items={[{ label: tr("gl:transactions.finance") }, { label: tr("gl:transactions.grand_livre"), href: "/journal" }, { label: tr("gl:transactions.transactions") }]} />
      <PageHeader title={tr("gl:transactions.transactions_du_grand_livre")} />
      <GuidanceBanner title={tr("gl:transactions.transactions_du_grand_livre")}
        description={tr("gl:transactions.ecritures_comptabilisees_depuis_les_livres_auxil")} />

      {askedEntry && !linked.isPending && !linkedEntry && <p role="alert" className="text-sm text-destructive">{(linked.error as Error | null)?.message ?? tr("gl:scope.entry_not_found")}</p>}
      {(summaryError ?? lotError) && <p role="alert" className="text-sm text-destructive">{tr("gl:scope.summary_failed", { message: ((summaryError ?? lotError) as Error).message })}</p>}
      {(
        <Tabs value={activeTab} onValueChange={(value) => setActiveTab(value as typeof activeTab)} className="min-w-0">
          <TabsList aria-label={tr("gl:transactions.origines_des_ecritures")} className="max-w-full overflow-x-auto">
            {tabs.map((t) => (
              <TabsTrigger value={t.id} key={t.id}
                className={cn("flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 transition-colors",
                  activeTab === t.id ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground")}>
                <t.icon className="w-3.5 h-3.5" />{t.label} {!TOOL_TABS.includes(t.id) && counts && <span className="text-muted-foreground">({fmt(counts[t.id] ?? 0)})</span>}
                {t.id === "approval" && toApprove > 0 && <span className="text-muted-foreground" data-testid="gl-approval-count">({toApprove})</span>}
              </TabsTrigger>
            ))}
          </TabsList>
          <TabsContent value="lots" className="mt-3">{activeTab === "lots" && <GLBatchHistoryLive module="GL" selectable />}</TabsContent>
          <TabsContent value="entry-batches" className="mt-3">{activeTab === "entry-batches" && (isLoading ? <p role="status" className="p-6 text-center"><Loader2 className="inline h-4 w-4 animate-spin" /></p>
            : error ? <p role="alert" className="p-6 text-center text-destructive">{(error as Error).message}</p>
            : <div className="space-y-3">{scope.lot && notice}<GlEntryBatches entries={entries} currency={currency} openId={params.get("batch")} onOpen={openEntryBatch} onEntry={setSelected} /></div>)}</TabsContent>
          <TabsContent value="approval" className="mt-3">{activeTab === "approval" && <GlApprovalQueue />}</TabsContent>
          <TabsContent value="lettering" className="mt-3">{activeTab === "lettering" && <GlLettering />}</TabsContent>
          <TabsContent value="recurring" className="mt-3">{activeTab === "recurring" && <GlRecurring />}</TabsContent>
          <TabsContent value="import" className="mt-3">{activeTab === "import" && <GlEntryImport />}</TabsContent>
          {!TOOL_TABS.includes(activeTab) && <TabsContent value={activeTab} className="space-y-3">
          {askedLot && !isLoading && !error && <div role="status" data-testid="gl-lot-banner" className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border border-border bg-muted/30 px-3 py-2 text-sm">
            <span className="font-mono font-medium text-foreground">{askedLot}</span>
            {lotEntry && <span>{tr("gl:transactions.lot_identity", { journal: journalLabel(lotEntry.journal_code ?? "", journals), period: lotEntry.entry_date.slice(0, 7) })}</span>}
            {lot && <><span>{tr("gl:transactions.lot_booked", { count: lot.booked, amount: fmt(lot.debit), currency })}</span>
            {lot.pending > 0 && <span className="text-warning">{tr("gl:transactions.lot_pending", { count: lot.pending, amount: fmt(lot.pendingDebit), currency })}</span>}
            {lot.drafts > 0 && <span className="text-muted-foreground">{tr("gl:transactions.lot_drafts", { count: lot.drafts })}</span>}</>}
            <span className="ml-auto" />
            {pendingOfLot.length > 0 && <GlTransferSelection entries={pendingOfLot} prominent testId="gl-transfer-lot" label={tr("gl:entries.transfer_lot", { count: pendingOfLot.length })} />}
            <Button type="button" variant="outline" size="sm" onClick={() => setActiveTab("lots")}>{tr("gl:transactions.lot_back")}</Button>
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
            <Input aria-label={tr("gl:transactions.periode")} type="month" className="h-8 text-xs w-48" value={period} onChange={(e) => setPeriod(e.target.value)} />
          </div>
          {notice}
          {askedLot && <div role="group" aria-label={tr("gl:entries.view")} className="flex flex-wrap gap-2">
            {LOT_VIEWS.map(([id, Icon, text]) =>
              <Button key={id} type="button" size="sm" variant={view === id ? "default" : "outline"} aria-pressed={view === id} className="gap-1.5 text-xs" onClick={() => setView(id)}><Icon className="h-3.5 w-3.5" /> {tr(text)}</Button>)}
          </div>}
          {isLoading ? <p role="status" className="p-6 text-center"><Loader2 className="w-4 h-4 animate-spin inline" /></p>
            : error ? <p role="alert" className="p-6 text-center text-destructive">{(error as Error).message}</p>
            : askedLot && view === "lines" ? <GlLotLines key={askedLot} lot={askedLot} rows={rows} currency={currency} tools={(shown) => journalPrint([...new Set(shown.map((l) => l.entry))])} />
            : <GlEntryList key={askedLot ? "lot" : "all"} id={askedLot ? "gl-lot-entries" : "gl-entries"} rows={rows} inLot={!!askedLot} currency={currency} label={tr("gl:transactions.ecritures_du_grand_livre")}
                scope={`${activeTab}|${askedLot}|${journal}|${period}|${search}`} empty={<><BookOpen className="w-4 h-4 inline mr-1" />{tr("gl:transactions.aucune_ecriture_pour_ces_criteres")}</>} onOpen={setSelected}
                tools={(grid, chosen) => <>
                  {journalPrint(grid.rows)}
                  <ExportMenu variant="outline" size="sm" className="h-8 text-xs gap-1 ml-auto" data-testid="btn-export-csv" onPick={(f) => void exporter(f, chosen.length ? chosen : grid.rows, chosen.length > 0)}>
                    <Download className="w-3.5 h-3.5" /> {tr("gl:transactions.exporter")}
                  </ExportMenu></>} />}
        </TabsContent>}</Tabs>
      )}
      <EntryDialog entry={selected} onClose={closeEntry} />
    </PageShell>
  );
}
