import { GlLettering } from "@/components/GlLettering";
import { GlRecurring } from "@/components/GlRecurring";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { appPrompt } from "@/lib/app-dialogs";
import { Table } from "@/components/ui/table";
import { PageHeader } from "@/components/PageHeader";
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { BulkBar, BulkButton, SelectAllHead, SelectCell, check, useBulkRun, useSelection, type Selection } from "@/components/BulkSelection";
import { ExportMenu } from "@/components/ExportMenu";
import { exportTable, type ExportFormat } from "@/lib/table-export";
import { useQuery } from "@tanstack/react-query";
import { BookOpen, Download, FileText, Link2, Loader2, RefreshCcw, Repeat, RotateCcw, Search } from "lucide-react";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { StatusBadge } from "@/components/StatusBadge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DocumentDetail, DocumentPrintButtons, documentFileName } from "@/components/DocumentDetail";
import { supabase } from "@/integrations/supabase/client";
import { useTenantId } from "@/hooks/use-tenant";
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
import { GlTransferOrigins } from "@/components/GlTransferOrigins";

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
};

const tabs = [
  { id: "auto", label: "Livres auxiliaires", icon: RefreshCcw },
  { id: "manual", label: "Écritures manuelles", icon: FileText },
  { id: "reversal", label: "Contre-passations", icon: RotateCcw },
  { id: "lettering", label: "Lettrage", icon: Link2 },
  { id: "recurring", label: "Abonnements et extournes", icon: Repeat },
] as const;
/** Onglets outils : ils ne listent pas d'écritures et n'ont pas de compteur. */
const TOOL_TABS: readonly string[] = ["lettering", "recurring"];

const fmt = (n: number) => n.toLocaleString("fr-FR", { maximumFractionDigits: 2 });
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
            + " batch:journal_batches(batch_number), lines:journal_lines(debit, credit, description, account:gl_accounts(code, name))")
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

/* ──────── ACTIONS GROUPÉES (écritures) ──────── */
// Impression des pièces choisies en un seul brouillard ; contre-passation des seules écritures manuelles
// comptabilisées (une écriture issue d'un livre auxiliaire s'annule par sa pièce : avoir, annulation de règlement…).
function GLBulkBar({ sel }: { sel: Selection<Entry> }) {
  const bulk = useBulkRun();
  const currency = useTenantCurrency();
  const { data: settings } = useGlDocumentSettings();
  const docs = sel.chosen;
  const reversibles = docs.filter((e) => e.source === "manual" && e.status === "posted").map((e) => e.id);
  const debit = docs.reduce((t, e) => t + sum(e, "debit"), 0);
  const credit = docs.reduce((t, e) => t + sum(e, "credit"), 0);
  return (
    <BulkBar count={docs.length} onClear={sel.clear} testId="bulk-bar-gl">
      <DocumentPrintButtons testId="gl-bulk-print" build={() => ({
        title: "Brouillard des écritures", fileName: `brouillard-${new Date().toISOString().slice(0, 10)}`, amountInWords: false,
        subtitle: `${docs.length} pièce(s) — montants en ${currency}`, currency, orientation: "landscape",
        draft: docs.some((e) => e.status === "draft"),
        header: [["Pièces", String(docs.length)], ["Du", docs.map((e) => e.entry_date).sort()[0] ?? "—"],
          ["Au", docs.map((e) => e.entry_date).sort().at(-1) ?? "—"], ["Journaux", [...new Set(docs.map((e) => e.journal_code ?? "—"))].join(", ")]],
        columns: [{ label: "Pièce" }, { label: "Date" }, { label: "Journal" }, { label: "Compte" }, { label: "Intitulé" }, { label: "Libellé" },
          { label: "Débit", align: "right" }, { label: "Crédit", align: "right" }],
        rows: [...docs].sort((a, b) => (a.piece_number ?? "").localeCompare(b.piece_number ?? "")).flatMap((e) => e.lines.map((l) => [
          e.piece_number ?? e.entry_number, e.entry_date, e.journal_code ?? "", l.account?.code ?? "", l.account?.name ?? "", l.description ?? e.description ?? "",
          Number(l.debit) ? fmt(Number(l.debit)) : "", Number(l.credit) ? fmt(Number(l.credit)) : ""])),
        footer: [["Total débit", fmt(debit)], ["Total crédit", fmt(credit)], ["Écart", fmt(debit - credit), true]],
        signatures: printSignatures(settings, "entry"),
      })} />
      <BulkButton count={reversibles.length} label="Contre-passer" danger disabled={bulk.isPending}
        onClick={async () => {
          const r = (await appPrompt(`Motif de la contre-passation de ${reversibles.length} écriture(s) manuelle(s)`));
          if (r && r.trim()) bulk.mutate({ ids: reversibles, done: "écriture(s) contre-passée(s)",
            invalidate: ["gl-transactions", "journal-entries", "gl-trial-balance", "account-balances"],
            run: async (id) => { if (isApiEnabled()) { await apiPost(`/api/v1/gl/journal-entries/${id}/reverse`, { reverse_date: new Date().toISOString().slice(0, 10), reason: r.trim() }); return; }
              check(await (supabase as any).rpc("reverse_journal_entry", { _entry_id: id, _reverse_date: new Date().toISOString().slice(0, 10), _reason: r.trim() })); } },
            { onSuccess: sel.clear });
        }} />
    </BulkBar>
  );
}

function EntryDialog({ entry, onClose }: { entry: Entry | null; onClose: () => void }) {
  const currency = useTenantCurrency();
  const { data: journals = [] } = useAccountingJournals();
  const { data: settings } = useGlDocumentSettings();
  if (!entry) return null;
  const title = `Écriture ${entry.piece_number ?? entry.entry_number}`;
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-3xl">
        <DialogHeader><DialogTitle className="text-sm">{title}</DialogTitle></DialogHeader>
        <DocumentDetail
          title={title} fileName={documentFileName(title)} print={{ amountInWords: false, currency, subtitle: `Montants en ${currency}`, draft: entry.status === "draft", signatures: printSignatures(settings, "entry") }}
          attachments={{ docType: "journal_entry", docId: entry.id }}
          header={[
            ["Journal", journalLabel(entry.journal_code, journals)],
            ["Date", entry.entry_date], ["Origine", sourceLabel(entry.source)],
            ["Statut", statusLabel(entry.status)], ["Lot", entry.batch?.batch_number ?? "—"],
            ["Libellé", entry.description ?? "—"],
          ]}
          columns={[{ label: "Compte" }, { label: "Intitulé" }, { label: "Libellé" }, { label: "Débit", align: "right" }, { label: "Crédit", align: "right" }]}
          rows={entry.lines.map((l) => [l.account?.code ?? "—", l.account?.name ?? "", l.description ?? "",
            Number(l.debit) ? fmt(Number(l.debit)) : "", Number(l.credit) ? fmt(Number(l.credit)) : ""])}
          footer={[["Total débit", fmt(sum(entry, "debit"))], ["Total crédit", fmt(sum(entry, "credit"))],
            ["Écart", fmt(sum(entry, "debit") - sum(entry, "credit")), true]]}
        />
        <GlTransferOrigins entryId={entry.id} />
      </DialogContent>
    </Dialog>
  );
}

export default function GLTransactions() {
  const currency = useTenantCurrency();
  const { data: settings } = useGlDocumentSettings();
  const { data: journals = [] } = useAccountingJournals();
  const [params, setParams] = useSearchParams();
  const asked = params.get("tab");
  const activeTab: (typeof tabs)[number]["id"] = tabs.some((t) => t.id === asked) ? (asked as (typeof tabs)[number]["id"]) : "auto";
  const setActiveTab = (id: string) => setParams((p) => { const n = new URLSearchParams(p); n.set("tab", id); return n; }, { replace: true });
  const [search, setSearch] = useState("");
  const [journal, setJournal] = useState("");
  const [period, setPeriod] = useState("");
  const [selected, setSelected] = useState<Entry | null>(null);
  const { data: entries = [], isLoading, error } = useGLEntries();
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

  const inTab = (e: Entry) => activeTab === "manual" ? e.source === "manual"
    : activeTab === "reversal" ? e.source === "reversal" : !["manual", "reversal"].includes(e.source);
  const rows = useMemo(() => entries.filter((e) => inTab(e)
    && (!journal || e.journal_code === journal)
    && (!period || e.entry_date.startsWith(period))
    && (!search || `${e.piece_number ?? ""} ${e.entry_number} ${e.description ?? ""} ${sourceLabel(e.source)}`.toLowerCase().includes(search.toLowerCase()))),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [entries, activeTab, journal, period, search]);
  const sel = useSelection<Entry>(rows, entryId);
  const counts = useMemo(() => Object.fromEntries(tabs.map((t) => [t.id, entries.filter((e) =>
    t.id === "manual" ? e.source === "manual" : t.id === "reversal" ? e.source === "reversal" : !["manual", "reversal"].includes(e.source)).length])), [entries]);

  const exporter = (f: ExportFormat = "csv") => exportTable(f, rows.map((e) => ({
    piece: e.piece_number ?? e.entry_number, date: e.entry_date, journal: e.journal_code ?? "", origine: sourceLabel(e.source),
    libelle: e.description ?? "", debit: sum(e, "debit"), credit: sum(e, "credit"), statut: statusLabel(e.status), lot: e.batch?.batch_number ?? "",
  })), [{ key: "piece", header: "N° pièce" }, { key: "date", header: "Date" }, { key: "journal", header: "Journal" },
    { key: "origine", header: "Origine" }, { key: "libelle", header: "Libellé" }, { key: "debit", header: "Débit" },
    { key: "credit", header: "Crédit" }, { key: "statut", header: "Statut" }, { key: "lot", header: "Lot" }], "ecritures-grand-livre");

  return (
    <PageShell>
      <Breadcrumb items={[{ label: "Finance" }, { label: "Grand livre", href: "/journal" }, { label: "Transactions" }]} />
      <PageHeader title="Transactions du grand livre" />
      <GuidanceBanner title="Transactions du grand livre"
        description="Écritures comptabilisées depuis les livres auxiliaires (ventes, achats, banque, paie, stock), écritures manuelles et contre-passations, avec leur journal, leur numéro de pièce et leur lot. Cliquez une écriture pour voir ses lignes." />

      {(
        <Tabs value={activeTab} onValueChange={(value) => setActiveTab(value as typeof activeTab)} className="min-w-0">
          <TabsList aria-label="Origines des écritures" className="max-w-full overflow-x-auto">
            {tabs.map((t) => (
              <TabsTrigger value={t.id} key={t.id}
                className={cn("flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 transition-colors",
                  activeTab === t.id ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground")}>
                <t.icon className="w-3.5 h-3.5" />{t.label} {!TOOL_TABS.includes(t.id) && <span className="text-muted-foreground">({counts[t.id] ?? 0})</span>}
              </TabsTrigger>
            ))}
          </TabsList>
          <TabsContent value="lettering" className="mt-3">{activeTab === "lettering" && <GlLettering />}</TabsContent>
          <TabsContent value="recurring" className="mt-3">{activeTab === "recurring" && <GlRecurring />}</TabsContent>
          {!TOOL_TABS.includes(activeTab) && <TabsContent value={activeTab} className="space-y-3">
          <div className="flex flex-wrap items-center gap-2 mt-3">
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-2 top-2 text-muted-foreground" />
              <Input aria-label="Rechercher une écriture" className="h-8 pl-7 text-xs w-64" placeholder="Pièce, libellé, origine…" value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
            <select aria-label="Journal" className="h-8 px-2 rounded-md border border-input bg-background text-xs" value={journal} onChange={(e) => setJournal(e.target.value)}>
              <option value="">Tous les journaux</option>
              {journals.map((j) => <option key={j.code} value={j.code}>{j.code} — {j.label}</option>)}
            </select>
            <Input aria-label="Période" type="month" className="h-8 text-xs w-40" value={period} onChange={(e) => setPeriod(e.target.value)} />
            <DocumentPrintButtons testId="gl-journal-print" disabled={rows.length === 0} build={() => {
              const docs = [...rows].sort((a, b) => a.entry_date.localeCompare(b.entry_date) || (a.piece_number ?? "").localeCompare(b.piece_number ?? ""));
              const debit = docs.reduce((t, e) => t + sum(e, "debit"), 0);
              const credit = docs.reduce((t, e) => t + sum(e, "credit"), 0);
              const titre = journal ? `Journal ${journalLabel(journal, journals)}` : "Livre-journal";
              return {
                title: titre, fileName: `journal-${journal || "general"}-${period || "toutes-periodes"}`, currency, amountInWords: false, orientation: "landscape",
                subtitle: `${period ? `Période ${period}` : "Toutes périodes"} — ${docs.length} pièce(s) — montants en ${currency}`,
                draft: docs.some((e) => e.status === "draft"),
                header: [["Journal", journal ? journalLabel(journal, journals) : "Tous les journaux"], ["Période", period || "Toutes"],
                  ["Du", dateFr(docs[0]?.entry_date ?? "") || "—"], ["Au", dateFr(docs.at(-1)?.entry_date ?? "") || "—"]],
                columns: [{ label: "Date" }, { label: "Pièce" }, { label: "Jl" }, { label: "Compte" }, { label: "Libellé" },
                  { label: "Débit", align: "right" }, { label: "Crédit", align: "right" }],
                rows: docs.flatMap((e) => e.lines.map((l) => [e.entry_date, e.piece_number ?? e.entry_number, e.journal_code ?? "",
                  `${l.account?.code ?? ""} ${l.account?.name ?? ""}`.trim(), l.description ?? e.description ?? "",
                  Number(l.debit) ? fmt(Number(l.debit)) : "", Number(l.credit) ? fmt(Number(l.credit)) : ""])),
                footer: [["Total débit", fmt(debit)], ["Total crédit", fmt(credit)], ["Écart", fmt(debit - credit), true]],
                signatures: printSignatures(settings, "entry"),
              };
            }} />
            <ExportMenu variant="outline" size="sm" className="h-8 text-xs gap-1 ml-auto" data-testid="btn-export-csv" onPick={(f) => void exporter(f)}>
              <Download className="w-3.5 h-3.5" /> Exporter
            </ExportMenu>
          </div>
          <div className="mt-3 rounded-md border border-border overflow-x-auto">
            <GLBulkBar sel={sel} />
            <Table aria-label="Écritures du grand livre" className="w-full text-xs">
              <thead className="bg-muted/30 text-muted-foreground">
                <tr>
                  <SelectAllHead sel={sel} pageIds={rows.map((e) => e.id)} label="Sélectionner toutes les écritures" />
                  <th className="p-2 text-left">N° pièce</th><th className="p-2 text-left">Date</th><th className="p-2 text-left">Journal</th>
                  <th className="p-2 text-left">Origine</th><th className="p-2 text-left">Libellé</th>
                  <th className="p-2 text-right">Débit</th><th className="p-2 text-right">Crédit</th><th className="p-2 text-left">Statut</th><th className="p-2 text-left">Lot</th>
                </tr>
              </thead>
              <tbody>
                {isLoading ? (
                  <tr><td colSpan={10} className="p-6 text-center"><Loader2 className="w-4 h-4 animate-spin inline" /></td></tr>
                ) : error ? (
                  <tr><td colSpan={10} className="p-6 text-center text-destructive">{(error as Error).message}</td></tr>
                ) : rows.length === 0 ? (
                  <tr><td colSpan={10} className="p-6 text-center text-muted-foreground"><BookOpen className="w-4 h-4 inline mr-1" />Aucune écriture pour ces critères.</td></tr>
                ) : rows.map((e) => (
                  <tr key={e.id} data-testid="gl-entry-row" className="border-t border-border cursor-pointer hover:bg-muted/40" onClick={() => setSelected(e)}>
                    <SelectCell sel={sel} id={e.id} label={`Sélectionner ${e.piece_number ?? e.entry_number}`} />
                    <td className="p-2 font-mono text-primary"><Button type="button" variant="link" className="h-auto min-h-11 max-w-full justify-start whitespace-normal p-0 text-left md:min-h-0 md:whitespace-nowrap" onClick={(event) => { event.stopPropagation(); setSelected(e); }}>{e.piece_number ?? e.entry_number}</Button></td>
                    <td className="p-2 tabular-nums">{e.entry_date}</td>
                    <td className="p-2">{e.journal_code ?? "—"}</td>
                    <td className="p-2">{sourceLabel(e.source)}</td>
                    <td className="p-2 truncate max-w-[22rem]">{e.description}</td>
                    <td className="p-2 text-right tabular-nums">{fmt(sum(e, "debit"))}</td>
                    <td className="p-2 text-right tabular-nums">{fmt(sum(e, "credit"))}</td>
                    <td className="p-2"><StatusBadge status={e.status === "posted" ? "success" : e.status === "reversed" ? "warning" : "info"} label={statusLabel(e.status)} /></td>
                    <td className="p-2 font-mono text-muted-foreground">{e.batch?.batch_number ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </div>
          <p className="text-[11px] text-muted-foreground mt-2">Écritures récurrentes : non disponibles à ce jour (aucun modèle n'est géré par la base).</p>
        </TabsContent>}</Tabs>
      )}
      <EntryDialog entry={selected} onClose={closeEntry} />
    </PageShell>
  );
}
