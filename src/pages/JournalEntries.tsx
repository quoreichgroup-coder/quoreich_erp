import { Table } from "@/components/ui/table";
import { PageHeader } from "@/components/PageHeader";
import { exportToCSV } from "@/lib/csv-export";
import { ExportMenu } from "@/components/ExportMenu";
import { exportTable } from "@/lib/table-export";
import { useState, useMemo, useRef, useEffect } from "react";
import { format } from "date-fns";
import { enGB, fr } from "date-fns/locale";
import { DocumentPrintButtons } from "@/components/DocumentDetail";
import { dateFr } from "@/lib/document-pdf";
import { useAccountingJournals, type AccountingJournal } from "@/hooks/use-accounting-journals";
import { useGlDocumentSettings } from "@/hooks/use-gl-books";
import { printSignatures, type GlDocumentSettings } from "@/lib/gl-books";
import { entryStatusLabel, journalLabel, sourceLabel as glSourceLabel, statusLabel as glStatusLabel } from "@/lib/gl-labels";
import { JournalEntryApproval } from "@/components/JournalEntryApproval";
import { useTenantCurrency } from "@/hooks/use-tenant-currency";
import { CalendarIcon, Plus, Trash2, Check, AlertCircle, X, Search, Download, Upload, RotateCcw, ChevronLeft, ChevronRight as ChevronRightIcon, ChevronsLeft, ChevronsRight, ArrowUpDown, Filter, Loader2 } from "lucide-react";
import { PageShell } from "@/components/PageShell";
import { FiscalYearLabel, useCurrentFiscalYear } from "@/components/FiscalYearLabel";
import { journalKpis } from "@/lib/gl-dashboard-kpis";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { GLSetupBanner } from "@/components/GLSetupChecklist";
import { StatusBadge } from "@/components/StatusBadge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { useJournalEntries, useGLAccounts, useCreateJournalEntry, type JournalEntry } from "@/hooks/use-journal-data";
import { useReverseJournalEntry } from "@/hooks/use-gl-data";
import { useMyAccess } from "@/hooks/use-my-access";
import { useAnalyticsSetup } from "@/hooks/use-analytics-setup";
import { requirementsFor, usableValues, type AnalyticAxis, type Requirement } from "@/lib/analytics-setup";
import { toast } from "sonner";
import { i18n, tr } from "@/i18n";
import { formatDate, formatNumber } from "@/lib/locale-format";
import { useTranslation } from "react-i18next";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";

const fmt = (n: number) => formatNumber(n, { maximumFractionDigits: 2 });
// Date de saisie : AAAA-MM-JJ pour la base, date longue dans la langue de l'interface pour l'affichage.
const isoDate = (d: Date) => format(d, "yyyy-MM-dd");
const longDate = (d: Date) => formatDate(isoDate(d), undefined, { day: "2-digit", month: "long", year: "numeric" });
// Comparaison au centime : 0,1 + 0,2 ne vaut pas 0,3 en virgule flottante.
const cents = (n: number) => Math.round(n * 100);

interface FormLine { id: number; account_id: string; label: string; debit: string; credit: string; analytics: Record<string, string>; }


let nextLineId = 3;

/** Pièce comptable imprimable : mêmes rubriques que la vue Transactions du grand livre. */
function entryPrintout(e: JournalEntry, currency: string, journals: AccountingJournal[], settings?: GlDocumentSettings) {
  const lines = e.lines || [];
  const dt = lines.reduce((s, l) => s + (l.debit || 0), 0);
  const ct = lines.reduce((s, l) => s + (l.credit || 0), 0);
  const piece = e.piece_number ?? e.entry_number;
  return {
    title: tr("gl:journal_entries.ecriture_piece", { piece: piece }), fileName: `ecriture-${piece}`, subtitle: tr("gl:journal_entries.montants_en_currency", { currency: currency }), currency,
    amountInWords: false, draft: e.status === "draft", signatures: printSignatures(settings, "entry"),
    header: [[tr("gl:journal_entries.journal"), journalLabel(e.journal_code, journals)], [tr("gl:journal_entries.date"), e.entry_date], [tr("gl:journal_entries.origine"), glSourceLabel(e.source)],
      [tr("gl:journal_entries.statut"), glStatusLabel(e.status)], [tr("gl:journal_entries.reference_interne"), e.entry_number], [tr("gl:journal_entries.libelle"), e.description || "—"]] as [string, string][],
    columns: [{ label: tr("gl:journal_entries.compte") }, { label: tr("gl:journal_entries.intitule") }, { label: tr("gl:journal_entries.libelle") }, { label: tr("gl:journal_entries.debit"), align: "right" as const }, { label: tr("gl:journal_entries.credit"), align: "right" as const }],
    rows: lines.map(l => [l.account?.code ?? "—", l.account?.name ?? "", l.description ?? "", l.debit ? fmt(l.debit) : "", l.credit ? fmt(l.credit) : ""]),
    footer: [[tr("gl:journal_entries.total_debit"), fmt(dt)], [tr("gl:journal_entries.total_credit"), fmt(ct)], [tr("gl:journal_entries.ecart"), fmt(dt - ct), true]] as [string, string, boolean?][],
  };
}

const JournalEntries = () => {
  // Charge le catalogue du grand livre (suspend jusqu'au chargement) et rerend la page au changement de langue.
  useTranslation("gl");
  const { data: entries = [], isPending: isLoading } = useJournalEntries();
  const { data: glAccounts = [] } = useGLAccounts();
  const createEntry = useCreateJournalEntry();
  // Colonnes analytiques : un axe actif de la société = une colonne. Aucun axe, aucune colonne.
  const { data: analyticsSetup } = useAnalyticsSetup();
  const activeAxes = useMemo(() => (analyticsSetup?.axes ?? []).filter(a => a.active), [analyticsSetup]);
  const requirementFor = (axis: AnalyticAxis, accountId: string): Requirement => {
    const code = glAccounts.find(a => a.id === accountId)?.code;
    if (!analyticsSetup || !code) return "optional";
    return requirementsFor(analyticsSetup, code).find(r => r.axis.id === axis.id)?.requirement ?? "optional";
  };
  const reverseEntry = useReverseJournalEntry();
  const { data: access } = useMyAccess();
  const canReverse = !!access?.permissions.includes("accounting.reverse_entry");
  const currency = useTenantCurrency();
  const { data: journals = [] } = useAccountingJournals();
  const { data: settings } = useGlDocumentSettings();

  const [selectedEntry, setSelectedEntry] = useState<JournalEntry | null>(null);
  // Le détail suit la liste relue (soumission, décision) au lieu de garder l'instantané du clic.
  useEffect(() => {
    if (!selectedEntry) return;
    const fresh = entries.find((e) => e.id === selectedEntry.id);
    if (fresh && fresh !== selectedEntry) setSelectedEntry(fresh);
  }, [entries, selectedEntry]);
  const [search, setSearch] = useState("");
  const [filterStatus, setFilterStatus] = useState("all");
  const [filterSource, setFilterSource] = useState("all");
  const [sortField, setSortField] = useState<"date" | "id" | "debitTotal">("date");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [showNewEntry, setShowNewEntry] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 10;

  // New entry form state
  const [entryDate, setEntryDate] = useState<Date>(new Date());
  const [entryRef, setEntryRef] = useState("");
  const [entryDesc, setEntryDesc] = useState("");
  // Une clé par saisie (V360) : un second envoi de la même saisie (double clic, relance après coupure)
  // rend l'écriture déjà créée au lieu d'en créer une autre. Renouvelée après un enregistrement réussi.
  const requestId = useRef(crypto.randomUUID());
  const [lines, setLines] = useState<FormLine[]>([
    { id: 1, account_id: "", label: "", debit: "", credit: "", analytics: {} },
    { id: 2, account_id: "", label: "", debit: "", credit: "", analytics: {} },
  ]);

  const addRow = () => setLines([...lines, { id: nextLineId++, account_id: "", label: "", debit: "", credit: "", analytics: {} }]);
  const removeRow = (id: number) => { if (lines.length > 2) setLines(lines.filter((l) => l.id !== id)); };
  const updateLine = (id: number, field: Exclude<keyof FormLine, "id" | "analytics">, value: string) => {
    setLines(lines.map((l) => (l.id === id ? { ...l, [field]: value } : l)));
  };

  const totalDebit = lines.reduce((s, l) => s + (parseFloat(l.debit) || 0), 0);
  const totalCredit = lines.reduce((s, l) => s + (parseFloat(l.credit) || 0), 0);
  const isBalanced = totalDebit > 0 && cents(totalDebit) === cents(totalCredit);

  // Derive display data from entries
  const enriched = useMemo(() => entries.map(e => {
    const debitTotal = (e.lines || []).reduce((s, l) => s + (l.debit || 0), 0);
    const creditTotal = (e.lines || []).reduce((s, l) => s + (l.credit || 0), 0);
    return { ...e, debitTotal, creditTotal };
  }), [entries]);

  // Filtering
  const filtered = useMemo(() => enriched
    .filter(e => {
      const q = search.toLowerCase();
      const matchSearch = !q || e.entry_number.toLowerCase().includes(q) || (e.piece_number ?? "").toLowerCase().includes(q) ||
        (e.description || "").toLowerCase().includes(q) ||
        glSourceLabel(e.source).toLowerCase().includes(q);
      const matchStatus = filterStatus === "all" || e.status === filterStatus;
      const matchSource = filterSource === "all" || e.source === filterSource;
      return matchSearch && matchStatus && matchSource;
    })
    .sort((a, b) => {
      const dir = sortDir === "asc" ? 1 : -1;
      if (sortField === "date") return dir * a.entry_date.localeCompare(b.entry_date);
      if (sortField === "id") return dir * a.entry_number.localeCompare(b.entry_number);
      return dir * (a.debitTotal - b.debitTotal);
    }), [enriched, search, filterStatus, filterSource, sortField, sortDir]);

  const totalPages = Math.ceil(filtered.length / pageSize);
  const paged = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  const toggleSort = (field: typeof sortField) => {
    if (sortField === field) setSortDir(d => d === "asc" ? "desc" : "asc");
    else { setSortField(field); setSortDir("desc"); }
  };

  // KPIs
  // WP23 : bornés à l'exercice en cours (voir src/lib/gl-dashboard-kpis.ts).
  const fiscalYear = useCurrentFiscalYear();
  const kpis = useMemo(() => journalKpis(entries, fiscalYear), [entries, fiscalYear]);
  const kpiScope = fiscalYear ? tr("gl:journal_entries.kpi_exercice", { code: fiscalYear.code }) : tr("gl:journal_entries.kpi_toutes_dates");

  const sourceColors: Record<string, string> = {
    ar_receipt: "bg-primary/10 text-primary",
    ap_payment: "bg-warning/80 text-warning",
    treasury: "bg-success/10 text-success",
    manual: "bg-muted text-muted-foreground",
  };
  const sourceLabel = glSourceLabel;
  const statusLabel = glStatusLabel;
  // Seules les origines présentes dans les écritures sont proposées au filtre.
  const sources = [...new Set(entries.map(e => e.source))].sort((a, b) => sourceLabel(a).localeCompare(sourceLabel(b), "fr"));

  const handleSave = async (status: "draft" | "posted") => {
    const ref = entryRef || `JE-${format(new Date(), "yyyyMMdd-HHmmss")}`;
    if (status === "posted") {
      // Même règle que la base (QG002), annoncée avant l'envoi. Un brouillon peut rester incomplet.
      const manque = lines.filter(l => l.account_id).flatMap(l =>
        activeAxes.filter(a => requirementFor(a, l.account_id) === "required" && !l.analytics[a.id])
          .map(a => `${a.name} sur le compte ${glAccounts.find(g => g.id === l.account_id)?.code}`));
      if (manque.length > 0) { toast.error(tr("gl:journal_entries.section_obligatoire_v0", { v0: [...new Set(manque)].join(" ; ") })); return; }
    }
    try {
    await createEntry.mutateAsync({
      entry_number: ref,
      entry_date: isoDate(entryDate),
      description: entryDesc,
      source: "manual",
      status,
      request_id: requestId.current,
      lines: lines.filter(l => l.account_id).map(l => ({
        account_id: l.account_id,
        description: l.label,
        debit: parseFloat(l.debit) || 0,
        credit: parseFloat(l.credit) || 0,
        analytics: l.analytics,
      })),
    });
    } catch {
      return; // refus déjà affiché par la mutation ; la saisie reste ouverte
    }
    requestId.current = crypto.randomUUID();
    setShowNewEntry(false);
    setLines([
      { id: 1, account_id: "", label: "", debit: "", credit: "", analytics: {} },
      { id: 2, account_id: "", label: "", debit: "", credit: "", analytics: {} },
    ]);
    setEntryDesc("");
    setEntryRef("");
  };

  if (showNewEntry) {
    return (
      <PageShell>
        <Breadcrumb items={[{ label: tr("gl:journal_entries.finance"), href: "/" }, { label: "GL", href: "/journal" }, { label: tr("gl:journal_entries.ecritures"), href: "/journal" }, { label: tr("gl:journal_entries.nouvelle_ecriture") }]} />

        <PageHeader title={tr("gl:journal_entries.nouvelle_ecriture")} description={<p className="text-xs text-muted-foreground">{tr("gl:journal_entries.saisir_une_ecriture_equilibree_debit_credit")}</p>} actions={<Button variant="outline" size="sm" onClick={() => setShowNewEntry(false)} className="gap-1.5 text-xs">
            <X className="w-3.5 h-3.5" /> {tr("gl:journal_entries.annuler")}
          </Button>} />

        <div className="card-elevated p-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-medium text-foreground mb-1.5 uppercase tracking-wider">{tr("gl:journal_entries.date")}</label>
              <Popover>
                <PopoverTrigger asChild>
                  <Button variant="outline" size="sm" className={cn("w-full justify-start text-left font-normal text-xs", !entryDate && "text-muted-foreground")}>
                    <CalendarIcon className="mr-2 h-3.5 w-3.5" />
                    {entryDate ? longDate(entryDate) : tr("gl:journal_entries.choisir_une_date")}
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-auto p-0" align="start">
                  <Calendar mode="single" locale={i18n.language === "en" ? enGB : fr} selected={entryDate} onSelect={(d) => d && setEntryDate(d)} initialFocus className="p-3 pointer-events-auto" />
                </PopoverContent>
              </Popover>
            </div>
            <div>
              <span className="block text-xs font-medium text-foreground mb-1.5 uppercase tracking-wider">{tr("gl:journal_entries.journal")}</span>
              {/* La base attribue le journal par l'origine (journal_for_source) à l'enregistrement : l'écran ne le devine pas. */}
              <p className="h-9 flex items-center text-xs text-muted-foreground">{tr("gl:journal_entries.attribue_a_l_enregistrement_selon_l_origine")} {glSourceLabel("manual")} {tr("gl:journal_entries.texte")}</p>
            </div>
            <label>
              <span className="block text-xs font-medium text-foreground mb-1.5 uppercase tracking-wider">{tr("gl:journal_entries.reference")}</span>
              <Input className="h-9 text-xs" value={entryRef} onChange={(e) => setEntryRef(e.target.value)} placeholder={tr("gl:journal_entries.generee_si_vide")} />
            </label>
            <label>
              <span className="block text-xs font-medium text-foreground mb-1.5 uppercase tracking-wider">{tr("gl:journal_entries.description")}</span>
              <Input className="h-9 text-xs" placeholder={tr("gl:journal_entries.libelle_de_l_ecriture")} value={entryDesc} onChange={(e) => setEntryDesc(e.target.value)} />
            </label>
          </div>
        </div>

        <div className="card-elevated overflow-hidden">
          <div className="overflow-x-auto">
            <Table aria-label={tr("gl:journal_entries.lignes_de_l_ecriture")} className="w-full text-xs">
              <thead>
                <tr className="bg-muted/50 border-b border-border">
                  <th className="text-left py-2.5 px-3 font-medium text-muted-foreground uppercase tracking-wider">{tr("gl:journal_entries.compte")}</th>
                  <th className="text-left py-2.5 px-3 font-medium text-muted-foreground uppercase tracking-wider">{tr("gl:journal_entries.description")}</th>
                  <th className="text-right py-2.5 px-3 font-medium text-muted-foreground uppercase tracking-wider">{tr("gl:journal_entries.debit")}</th>
                  <th className="text-right py-2.5 px-3 font-medium text-muted-foreground uppercase tracking-wider">{tr("gl:journal_entries.credit")}</th>
                  {activeAxes.map(a => (
                    <th key={a.id} className="text-left py-2.5 px-3 font-medium text-muted-foreground uppercase tracking-wider">{a.name}</th>
                  ))}
                  <th className="w-10"></th>
                </tr>
              </thead>
              <tbody>
                {lines.map((line) => (
                  <tr key={line.id} className="border-b border-border/50 hover:bg-muted/20">
                    <td className="py-1.5 px-3">
                      <Select value={line.account_id} onValueChange={(v) => updateLine(line.id, "account_id", v)}>
                        <SelectTrigger aria-label={tr("gl:journal_entries.compte_de_la_ligne")} className="border-0 bg-transparent shadow-none h-8 text-xs"><SelectValue placeholder={tr("gl:journal_entries.compte")} /></SelectTrigger>
                        <SelectContent>{glAccounts.map(a => <SelectItem key={a.id} value={a.id}>{a.code} {tr("gl:journal_entries.texte_2")} {a.name}</SelectItem>)}</SelectContent>
                      </Select>
                    </td>
                    <td className="py-1.5 px-3"><Input aria-label={tr("gl:journal_entries.libelle_de_la_ligne")} className="border-0 bg-transparent shadow-none h-8 text-xs" placeholder={tr("gl:journal_entries.libelle")} value={line.label} onChange={(e) => updateLine(line.id, "label", e.target.value)} /></td>
                    <td className="py-1.5 px-3"><Input aria-label={tr("gl:journal_entries.debit")} className="border-0 bg-transparent shadow-none h-8 text-xs text-right tabular-nums" placeholder="0" type="number" value={line.debit} onChange={(e) => updateLine(line.id, "debit", e.target.value)} /></td>
                    <td className="py-1.5 px-3"><Input aria-label={tr("gl:journal_entries.credit")} className="border-0 bg-transparent shadow-none h-8 text-xs text-right tabular-nums" placeholder="0" type="number" value={line.credit} onChange={(e) => updateLine(line.id, "credit", e.target.value)} /></td>
                    {activeAxes.map(axis => {
                      const need = requirementFor(axis, line.account_id);
                      return (
                        <td key={axis.id} className="py-1.5 px-3">
                          <select
                            aria-label={`${axis.name}, ligne ${line.id}`}
                            data-testid={`je-line-${line.id}-axis-${axis.code}`}
                            value={line.analytics[axis.id] ?? ""}
                            disabled={need === "forbidden"}
                            aria-invalid={need === "required" && !line.analytics[axis.id] ? true : undefined}
                            onChange={(e) => setLines(ls => ls.map(l => l.id === line.id ? { ...l, analytics: { ...l.analytics, [axis.id]: e.target.value } } : l))}
                            className="h-8 w-full min-w-28 rounded-md border border-input bg-background px-2 text-xs disabled:opacity-50 aria-[invalid=true]:border-destructive"
                          >
                            <option value="">{need === "forbidden" ? tr("gl:journal_entries.interdit") : need === "required" ? tr("gl:journal_entries.obligatoire") : "—"}</option>
                            {usableValues(axis, isoDate(entryDate)).map(v => <option key={v.id} value={v.id}>{v.code} {v.name}</option>)}
                          </select>
                        </td>
                      );
                    })}
                    <td className="py-1.5 px-3 text-center"><Button aria-label={tr("gl:journal_entries.supprimer_la_ligne")} variant="ghost" size="icon" className="h-7 w-7 text-muted-foreground hover:text-destructive" onClick={() => removeRow(line.id)}><Trash2 className="w-3.5 h-3.5" /></Button></td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </div>
          <div className="p-3 border-t border-border">
            <Button variant="outline" size="sm" onClick={addRow} className="gap-1.5 text-xs h-8"><Plus className="w-3.5 h-3.5" /> {tr("gl:journal_entries.ajouter_une_ligne")}</Button>
          </div>
        </div>

        {/* Validation Footer */}
        <div className="card-elevated p-4">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div className="flex items-center gap-6">
              <div><span className="text-[11px] text-muted-foreground uppercase tracking-wider">{tr("gl:journal_entries.total_debit")}</span><p className="text-base font-semibold tabular-nums">{fmt(totalDebit)}</p></div>
              <div><span className="text-[11px] text-muted-foreground uppercase tracking-wider">{tr("gl:journal_entries.total_credit")}</span><p className="text-base font-semibold tabular-nums">{fmt(totalCredit)}</p></div>
              <div className="flex items-center gap-2">
                {isBalanced ? (
                  <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-success/10 border border-success/20">
                    <Check className="w-4 h-4 text-success" />
                    <span className="text-sm font-medium text-success">{tr("gl:journal_entries.equilibree")}</span>
                  </div>
                ) : totalDebit > 0 || totalCredit > 0 ? (
                  <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-destructive/10 border border-destructive/20">
                    <AlertCircle className="w-4 h-4 text-destructive" />
                    <span className="text-sm font-medium text-destructive">{tr("gl:journal_entries.desequilibree_ecart")} {fmt(Math.abs(totalDebit - totalCredit))})</span>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-1.5 px-3 py-1.5 rounded-md bg-muted border border-border">
                    <AlertCircle className="w-4 h-4 text-muted-foreground" />
                    <span className="text-sm font-medium text-muted-foreground">{tr("gl:journal_entries.saisir_les_montants")}</span>
                  </div>
                )}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" size="sm" className="text-xs" disabled={createEntry.isPending} onClick={() => handleSave("draft")}>{tr("gl:journal_entries.enregistrer_en_brouillon")}</Button>
              <Button size="sm" disabled={!isBalanced || createEntry.isPending} className="text-xs gap-1.5" onClick={() => handleSave("posted")}>
                {createEntry.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />} {tr("gl:journal_entries.comptabiliser")}
              </Button>
            </div>
          </div>
        </div>
      </PageShell>
    );
  }

  return (
    <PageShell>
      <Breadcrumb items={[{ label: tr("gl:journal_entries.finance"), href: "/" }, { label: "GL", href: "/journal" }, { label: tr("gl:journal_entries.ecritures") }]} />
      <GuidanceBanner message={tr("gl:journal_entries.saisir_consulter_imprimer_et_contre_passer_les")} />
      <GLSetupBanner />

      {/* Header */}
      <PageHeader title={tr("gl:journal_entries.ecritures")} description={<FiscalYearLabel prefix={tr("gl:journal_entries.grand_livre")} />} actions={<div className="flex flex-wrap items-center gap-2">
          <ExportMenu variant="outline" size="sm" className="gap-1.5 text-xs h-8" data-testid="btn-export-csv" onPick={(f) => exportTable(f,
            filtered.map((e: any) => ({ piece: e.piece_number ?? "", journal: e.journal_code ?? "", numero: e.entry_number, date: e.entry_date, libelle: e.description ?? "", source: sourceLabel(e.source), statut: entryStatusLabel(e), debit: e.debitTotal, credit: e.creditTotal })),
            [{ key: "piece", header: tr("gl:journal_entries.n_piece") }, { key: "journal", header: tr("gl:journal_entries.journal") }, { key: "numero", header: tr("gl:journal_entries.reference_interne") }, { key: "date", header: tr("gl:journal_entries.date") }, { key: "libelle", header: tr("gl:journal_entries.libelle") }, { key: "source", header: tr("gl:journal_entries.source") },
             { key: "statut", header: tr("gl:journal_entries.statut") }, { key: "debit", header: tr("gl:journal_entries.debit") }, { key: "credit", header: tr("gl:journal_entries.credit") }], "ecritures-comptables")}><Download className="w-3.5 h-3.5" /> {tr("gl:journal_entries.exporter")}</ExportMenu>
          <Button size="sm" onClick={() => setShowNewEntry(true)} className="gap-1.5 text-xs h-8"><Plus className="w-3.5 h-3.5" /> {tr("gl:journal_entries.nouvelle_ecriture")}</Button>
        </div>} />

      {/* KPIs (WP23) : chaque tuile porte sa définition. */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4" data-testid="gl-dashboard-kpis">
        {[
          { key: "posted", label: tr("gl:journal_entries.ecritures_comptabilisees"), value: String(kpis.posted), def: tr("gl:journal_entries.kpi_def_posted", { scope: kpiScope }) },
          { key: "drafts", label: tr("gl:journal_entries.ecritures_en_brouillon"), value: String(kpis.drafts), def: tr("gl:journal_entries.kpi_def_drafts"), warn: kpis.drafts > 0 },
          { key: "movements", label: tr("gl:journal_entries.kpi_mouvements"), value: fmt(kpis.movements), unit: currency, def: tr("gl:journal_entries.kpi_def_movements", { scope: kpiScope }) },
          { key: "reversed", label: tr("gl:journal_entries.kpi_contre_passees"), value: String(kpis.reversed), def: tr("gl:journal_entries.kpi_def_reversed", { scope: kpiScope }) },
        ].map((k) => (
          <div key={k.key} className="card-elevated p-4" title={k.def} data-testid={`gl-kpi-${k.key}`}>
            <p className="text-[10px] uppercase tracking-wider text-muted-foreground font-medium">{k.label}</p>
            <p className={cn("text-xl font-semibold tabular-nums mt-1", k.warn && "text-warning")}>{k.value}{k.unit && <span className="text-xs font-normal text-muted-foreground"> {k.unit}</span>}</p>
            <p className="text-[10px] text-muted-foreground mt-1">{kpiScope}</p>
          </div>
        ))}
      </div>

      {/* Main Table with Filters + Detail Panel */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className={cn("space-y-4", selectedEntry ? "lg:col-span-2" : "lg:col-span-3")}>
          <div className="card-elevated">
            {/* Search + Filters */}
            <div className="p-3 border-b border-border flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground" />
                <input aria-label={tr("gl:journal_entries.rechercher_par_piece_libelle_origine")} type="text" placeholder={tr("gl:journal_entries.rechercher_par_piece_libelle_origine")} value={search} onChange={e => { setSearch(e.target.value); setCurrentPage(1); }}
                  className="w-full h-8 pl-8 pr-3 rounded-md border border-input bg-background text-sm focus:outline-none focus:ring-1 focus:ring-ring" />
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <Filter className="w-3 h-3 text-muted-foreground" />
                {(["all", "draft", "posted", "reversed"] as const).map(s => (
                  <Button variant="ghost" type="button" key={s} aria-pressed={filterStatus === s} onClick={() => { setFilterStatus(s); setCurrentPage(1); }}
                    className={cn("h-7 px-2.5 rounded text-xs font-medium transition-colors",
                      filterStatus === s ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground hover:bg-accent"
                    )}>{s === "all" ? tr("gl:journal_entries.tous_les_statuts") : statusLabel(s)}</Button>
                ))}
              </div>
              <select aria-label={tr("gl:journal_entries.origine")} value={filterSource} onChange={e => { setFilterSource(e.target.value); setCurrentPage(1); }}
                className="h-8 max-w-full rounded-md border border-input bg-background px-2 text-xs">
                <option value="all">{tr("gl:journal_entries.toutes_les_origines")}</option>
                {sources.map(s => <option key={s} value={s}>{sourceLabel(s)}</option>)}
              </select>
            </div>

            {/* Table */}
            <div className="overflow-x-auto">
              {isLoading ? (
                <div className="flex items-center justify-center py-12">
                  <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
                </div>
              ) : (
                <Table aria-label={tr("gl:journal_entries.ecritures_comptables")} className="data-table">
                  <thead>
                    <tr>
                      <th className="cursor-pointer" aria-sort={sortField === "id" ? (sortDir === "asc" ? "ascending" : "descending") : "none"}><Button type="button" variant="ghost" onClick={() => toggleSort("id")} className="h-auto justify-start px-0 text-xs">
                        <span className="flex items-center gap-1">{tr("gl:journal_entries.n_de_piece")} <ArrowUpDown className="w-3 h-3" /></span>
                      </Button></th>
                      <th className="cursor-pointer" aria-sort={sortField === "date" ? (sortDir === "asc" ? "ascending" : "descending") : "none"}><Button type="button" variant="ghost" onClick={() => toggleSort("date")} className="h-auto justify-start px-0 text-xs">
                        <span className="flex items-center gap-1">{tr("gl:journal_entries.date")} <ArrowUpDown className="w-3 h-3" /></span>
                      </Button></th>
                      <th>{tr("gl:journal_entries.libelle")}</th>
                      <th>{tr("gl:journal_entries.origine")}</th>
                      <th className="text-right cursor-pointer" aria-sort={sortField === "debitTotal" ? (sortDir === "asc" ? "ascending" : "descending") : "none"}><Button type="button" variant="ghost" onClick={() => toggleSort("debitTotal")} className="h-auto justify-start px-0 text-xs">
                        <span className="flex items-center justify-end gap-1">{tr("gl:journal_entries.total_debit")} <ArrowUpDown className="w-3 h-3" /></span>
                      </Button></th>
                      <th className="text-right">{tr("gl:journal_entries.total_credit")}</th>
                      <th>{tr("gl:journal_entries.statut")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {paged.length === 0 ? (
                      <tr><td colSpan={7} className="text-center py-8 text-muted-foreground">{tr("gl:journal_entries.aucune_ecriture")}</td></tr>
                    ) : paged.map(e => (
                      <tr key={e.id} onClick={() => setSelectedEntry(e)}
                        className={cn("cursor-pointer", selectedEntry?.id === e.id && "bg-muted/40")}>
                        <td className="font-medium text-foreground tabular-nums" title={e.entry_number}><Button type="button" variant="link" className="h-auto min-h-11 max-w-full justify-start whitespace-normal p-0 text-left md:min-h-0 md:whitespace-nowrap" onClick={(event) => { event.stopPropagation(); setSelectedEntry(e); }}>{e.piece_number ?? e.entry_number}<span className="ml-1 text-[10px] text-muted-foreground">{e.journal_code}</span></Button></td>
                        <td className="tabular-nums">{dateFr(e.entry_date)}</td>
                        <td className="max-w-[200px] truncate">{e.description || "—"}</td>
                        <td>
                          <span className={cn("text-[10px] px-2 py-0.5 rounded font-medium", sourceColors[e.source] || "bg-muted text-muted-foreground")}>{sourceLabel(e.source)}</span>
                        </td>
                        <td className="text-right tabular-nums font-medium">{fmt(e.debitTotal)}</td>
                        <td className="text-right tabular-nums font-medium">{fmt(e.creditTotal)}</td>
                        <td><StatusBadge status={entryStatusLabel(e)} /></td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              )}
            </div>

            {/* Pagination */}
            <div className="p-3 border-t border-border flex flex-wrap items-center justify-between">
              <p className="text-xs text-muted-foreground">{tr("gl:journal_entries.ecritures_page_sur", { n: filtered.length, page: currentPage, pages: totalPages || 1 })}</p>
              <div className="flex flex-wrap items-center gap-1">
                <Button aria-label={tr("gl:journal_entries.premiere_page")} variant="outline" size="icon" className="h-7 w-7" disabled={currentPage <= 1} onClick={() => setCurrentPage(1)}><ChevronsLeft className="w-3.5 h-3.5" /></Button>
                <Button aria-label={tr("gl:journal_entries.page_precedente")} variant="outline" size="icon" className="h-7 w-7" disabled={currentPage <= 1} onClick={() => setCurrentPage(p => p - 1)}><ChevronLeft className="w-3.5 h-3.5" /></Button>
                <Button aria-label={tr("gl:journal_entries.page_suivante")} variant="outline" size="icon" className="h-7 w-7" disabled={currentPage >= totalPages} onClick={() => setCurrentPage(p => p + 1)}><ChevronRightIcon className="w-3.5 h-3.5" /></Button>
                <Button aria-label={tr("gl:journal_entries.derniere_page")} variant="outline" size="icon" className="h-7 w-7" disabled={currentPage >= totalPages} onClick={() => setCurrentPage(totalPages)}><ChevronsRight className="w-3.5 h-3.5" /></Button>
              </div>
            </div>
          </div>
        </div>

        {/* Detail Panel (Right) */}
        {selectedEntry && (
          <div className="card-elevated lg:col-span-1">
            <div className="p-3 border-b border-border flex flex-wrap items-center justify-between">
              <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">{tr("gl:journal_entries.detail_de_l_ecriture")}</p>
              <div className="flex flex-wrap items-center gap-1">
                {selectedEntry.status === "posted" && canReverse && (
                  <AlertDialog>
                    <AlertDialogTrigger asChild>
                      <Button size="sm" variant="outline" className="h-7 text-[11px] gap-1" disabled={reverseEntry.isPending}>
                        {reverseEntry.isPending ? <Loader2 className="w-3 h-3 animate-spin" /> : <RotateCcw className="w-3 h-3" />}
                        {tr("gl:journal_entries.contre_passer")}
                      </Button>
                    </AlertDialogTrigger>
                    <AlertDialogContent>
                      <AlertDialogHeader>
                        <AlertDialogTitle>{tr("gl:journal_entries.contre_passer_l_ecriture")} {selectedEntry.entry_number} ?</AlertDialogTitle>
                        <AlertDialogDescription>
                          {tr("gl:journal_entries.une_nouvelle_ecriture_de_contre_passation_invers")}
                        </AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel>{tr("gl:journal_entries.annuler")}</AlertDialogCancel>
                        <AlertDialogAction onClick={() => reverseEntry.mutate({ entryId: selectedEntry.id })}>{tr("gl:journal_entries.contre_passer")}</AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                )}
                <DocumentPrintButtons testId="je-print" build={() => entryPrintout(selectedEntry, currency, journals, settings)} />
                <Button aria-label={tr("gl:journal_entries.fermer_le_detail")} variant="ghost" type="button" onClick={() => setSelectedEntry(null)} className="p-1 rounded hover:bg-muted"><X className="w-3.5 h-3.5 text-muted-foreground" /></Button>
              </div>
            </div>
            <div className="p-4 space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div><p className="text-[10px] uppercase tracking-wider text-muted-foreground">{tr("gl:journal_entries.n_piece_journal")}</p><p className="text-sm font-medium tabular-nums">{selectedEntry.piece_number ?? selectedEntry.entry_number} · {selectedEntry.journal_code ?? "—"}</p></div>
                <div><p className="text-[10px] uppercase tracking-wider text-muted-foreground">{tr("gl:journal_entries.date")}</p><p className="text-sm tabular-nums">{dateFr(selectedEntry.entry_date)}</p></div>
                <div><p className="text-[10px] uppercase tracking-wider text-muted-foreground">{tr("gl:journal_entries.origine")}</p><p className="text-sm"><span className={cn("text-[10px] px-2 py-0.5 rounded font-medium", sourceColors[selectedEntry.source])}>{sourceLabel(selectedEntry.source)}</span></p></div>
                <div><p className="text-[10px] uppercase tracking-wider text-muted-foreground">{tr("gl:journal_entries.statut")}</p><StatusBadge status={entryStatusLabel(selectedEntry)} /></div>
                <div className="col-span-1 sm:col-span-2"><p className="text-[10px] uppercase tracking-wider text-muted-foreground">{tr("gl:journal_entries.libelle")}</p><p className="text-sm">{selectedEntry.description || "—"}</p></div>
              </div>
              <JournalEntryApproval entry={selectedEntry} />

              {/* Balanced indicator */}
              {(() => {
                const dt = (selectedEntry.lines || []).reduce((s, l) => s + (l.debit || 0), 0);
                const ct = (selectedEntry.lines || []).reduce((s, l) => s + (l.credit || 0), 0);
                const bal = cents(dt) === cents(ct);
                return (
                  <div className={cn("flex items-center gap-2 px-3 py-2 rounded-md border", bal ? "bg-success/10 border-success/20" : "bg-destructive/10 border-destructive/20")}>
                    {bal ? <><Check className="w-4 h-4 text-success" /><span className="text-xs font-medium text-success">{tr("gl:journal_entries.equilibree")}</span></> : <><AlertCircle className="w-4 h-4 text-destructive" /><span className="text-xs font-medium text-destructive">{tr("gl:journal_entries.desequilibree")}</span></>}
                  </div>
                );
              })()}

              {/* Ledger detail */}
              <div className="border-t border-border pt-3">
                <p className="text-[10px] uppercase tracking-wider text-muted-foreground mb-2">{tr("gl:journal_entries.lignes_de_l_ecriture")}</p>
                <div className="space-y-2">
                  {(selectedEntry.lines || []).map((l, i) => (
                    <div key={i} className="p-2.5 rounded-md border border-border bg-muted/20 space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between">
                        <span className="text-xs font-medium text-foreground">{l.account ? `${l.account.code} – ${l.account.name}` : tr("gl:journal_entries.compte_inconnu")}</span>
                      </div>
                      <p className="text-[11px] text-muted-foreground">{l.description || "—"}</p>
                      <div className="grid grid-cols-2 gap-2">
                        <div><span className="text-[10px] text-muted-foreground">{tr("gl:journal_entries.debit")}</span><p className="text-xs tabular-nums font-medium">{l.debit > 0 ? fmt(l.debit) : "—"}</p></div>
                        <div><span className="text-[10px] text-muted-foreground">{tr("gl:journal_entries.credit")}</span><p className="text-xs tabular-nums font-medium">{l.credit > 0 ? fmt(l.credit) : "—"}</p></div>
                      </div>
                      <div className="flex items-center gap-3 flex-wrap">
                        {l.cost_center && <span className="text-[10px] px-1.5 py-0.5 rounded bg-muted text-muted-foreground">{l.cost_center}</span>}
                        {l.department && <span className="text-[10px] px-1.5 py-0.5 rounded bg-muted text-muted-foreground">{l.department}</span>}
                        {l.project && <span className="text-[10px] px-1.5 py-0.5 rounded bg-muted text-muted-foreground">{l.project}</span>}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Totals */}
              <div className="border-t border-border pt-3 flex flex-wrap items-center justify-between">
                <div>
                  <span className="text-[10px] text-muted-foreground uppercase tracking-wider">{tr("gl:journal_entries.total_debit")}</span>
                  <p className="text-sm font-semibold tabular-nums">{fmt((selectedEntry.lines || []).reduce((s, l) => s + (l.debit || 0), 0))}</p>
                </div>
                <div className="text-right">
                  <span className="text-[10px] text-muted-foreground uppercase tracking-wider">{tr("gl:journal_entries.total_credit")}</span>
                  <p className="text-sm font-semibold tabular-nums">{fmt((selectedEntry.lines || []).reduce((s, l) => s + (l.credit || 0), 0))}</p>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </PageShell>
  );
};

export default JournalEntries;
