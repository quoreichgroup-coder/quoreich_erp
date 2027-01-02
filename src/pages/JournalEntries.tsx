import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHeader } from "@/components/PageHeader";
import { ExportMenu } from "@/components/ExportMenu";
import { DraftEntryActions } from "@/components/DraftEntryActions";
import { GlEntryList } from "@/components/GlEntryList";
import { usePostManualEntries } from "@/hooks/use-post-manual-entries";
import { InsertResult } from "@/components/notes/InsertResult";
import { appConfirm } from "@/lib/app-dialogs";
import { entryAmount, isPostableDraft, type GlEntry } from "@/lib/gl-entries";
import { exportTable, type ExportFormat } from "@/lib/table-export";
import { useState, useMemo, useRef, useEffect } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useGlEntryBatches } from "@/hooks/use-gl-entry-batches";
import { entryBatchPath } from "@/lib/gl-entry-batches";
import { format } from "date-fns";
import { enGB, fr } from "date-fns/locale";
import { DocumentPrintButtons } from "@/components/DocumentDetail";
import { dateFr } from "@/lib/document-pdf";
import { useAccountingJournals, type AccountingJournal } from "@/hooks/use-accounting-journals";
import { useGlDocumentSettings } from "@/hooks/use-gl-books";
import { printSignatures, reversalDate, type GlDocumentSettings } from "@/lib/gl-books";
import { entryStatusLabel, journalLabel, sourceLabel as glSourceLabel, statusLabel as glStatusLabel } from "@/lib/gl-labels";
import { JournalEntryApproval } from "@/components/JournalEntryApproval";
import { useTenantCurrency } from "@/hooks/use-tenant-currency";
import { ArrowLeft, CalendarIcon, Plus, Trash2, Check, AlertCircle, X, Search, Download, RotateCcw, Filter, Loader2 } from "lucide-react";
import { PageShell } from "@/components/PageShell";
import { FiscalYearLabel, useCurrentFiscalYear } from "@/components/FiscalYearLabel";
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
import { useJournalEntries, useGLAccounts, useCreateJournalEntry, useJournalDraft, useUpdateJournalEntry, type JournalEntry } from "@/hooks/use-journal-data";
import { useReverseJournalEntry } from "@/hooks/use-gl-data";
import { useMyAccess } from "@/hooks/use-my-access";
import { useEntryRights } from "@/hooks/use-entry-rights";
import { EntryScopeNotice, MissingRight } from "@/components/GlEntryScope";
import { useGlEntrySummary, useServerSearch } from "@/hooks/use-gl-entry-list";
import { exactKpis, isMonth, isTruncated, mergeEntries, monthBounds, periodScope, summaryTotal } from "@/lib/gl-entry-scope";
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

interface FormLine { id: number; account_id: string; label: string; debit: string; credit: string; analytics: Record<string, string>;
  /** Anciens axes en texte libre d'une ligne existante : l'écran ne les saisit pas, il les conserve. */
  kept?: { cost_center: string | null; department: string | null; project: string | null } }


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
  useTranslation(["gl", "documents", "maintenance"]);
  const [search, setSearch] = useState("");
  // Sans mois : les plus récentes et tout ce qui reste à traiter. Avec un mois : toutes ses écritures.
  const [period, setPeriod] = useState("");
  const scope = periodScope(period);
  const { data: listed, isPending: isLoading, error: loadError } = useJournalEntries(scope);
  const truncated = isTruncated(listed?.length ?? 0, scope);
  // Liste incomplète : la recherche part au serveur.
  const searchScope = useServerSearch(search, truncated, scope);
  const found = useJournalEntries(searchScope ?? undefined, !!searchScope);
  const searchCapped = !!searchScope && isTruncated(found.data?.length ?? 0, searchScope);
  const partial = truncated && !(searchScope && found.data && !searchCapped);
  const entries = useMemo(() => found.data && searchScope ? mergeEntries(listed ?? [], found.data) : listed ?? [], [listed, found.data, searchScope]);
  const { data: glAccounts = [] } = useGLAccounts();
  const createEntry = useCreateJournalEntry();
  const navigate = useNavigate();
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
  const { ready, canEnter, canPost } = useEntryRights();
  const postEntries = usePostManualEntries();
  const postDraft = async (e: JournalEntry) => {
    if (await appConfirm(tr("gl:entries.confirm_post", { count: 1, total: fmt(entryAmount(e as GlEntry, "debit")), currency }))) postEntries.mutate({ ids: [e.id] });
  };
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
  const [filterStatus, setFilterStatus] = useState("all");
  const [filterSource, setFilterSource] = useState("all");
  // Saisie ouverte depuis un lot : /journal?new=1&batch=<id>. Elle reste ouverte après chaque écriture, pour enchaîner.
  const [params, setParams] = useSearchParams();
  const fromBatch = params.get("batch");
  // Correction d'un brouillon (V496) : /journal?edit=<id>, même formulaire que la saisie.
  const editId = params.get("edit");
  const showNewEntry = params.get("new") === "1" || !!editId;
  const setShowNewEntry = (on: boolean) => setParams(on ? { new: "1" } : {});
  const { data: entryBatches = [] } = useGlEntryBatches();
  const [chosenBatch, setChosenBatch] = useState("");
  const batchId = fromBatch ?? chosenBatch;
  const batch = entryBatches.find((b) => b.id === batchId);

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

  const { data: draft, error: draftError } = useJournalDraft(editId);
  const updateEntry = useUpdateJournalEntry();
  // Repris une seule fois : une relecture en arrière-plan n'écrase pas la correction en cours.
  const loaded = useRef<{ id: string; revision: number } | null>(null);
  useEffect(() => {
    if (!editId) {
      if (loaded.current) resetForm();
      loaded.current = null;
      return;
    }
    if (!draft || draft.id !== editId || loaded.current?.id === editId) return;
    loaded.current = { id: draft.id, revision: draft.revision };
    const [y, m, d] = draft.entry_date.split("-").map(Number);
    setEntryDate(new Date(y, m - 1, d));
    setEntryRef(draft.entry_number);
    setEntryDesc(draft.description ?? "");
    setChosenBatch(draft.entry_batch_id ?? "");
    setLines(draft.lines.map((l) => ({ id: nextLineId++, account_id: l.account_id, label: l.description ?? "", debit: Number(l.debit) ? String(l.debit) : "", credit: Number(l.credit) ? String(l.credit) : "",
      analytics: Object.fromEntries(l.journal_line_analytics.map((a) => [a.axis_id, a.value_id])), kept: { cost_center: l.cost_center, department: l.department, project: l.project } })));
  }, [editId, draft]);
  function resetForm() {
    setLines([
      { id: 1, account_id: "", label: "", debit: "", credit: "", analytics: {} },
      { id: 2, account_id: "", label: "", debit: "", credit: "", analytics: {} },
    ]);
    setEntryDate(new Date());
    setEntryDesc("");
    setEntryRef("");
    setChosenBatch("");
  }
  const saving = createEntry.isPending || updateEntry.isPending;
  // Relire avant d'écrire : sans la version de la base, la correction n'est pas proposée.
  const editable = !draft || (draft.source === "manual" && draft.status === "draft" && draft.approval_status !== "submitted");

  const addRow = () => setLines([...lines, { id: nextLineId++, account_id: "", label: "", debit: "", credit: "", analytics: {} }]);
  const removeRow = (id: number) => { if (lines.length > 2) setLines(lines.filter((l) => l.id !== id)); };
  const updateLine = (id: number, field: Exclude<keyof FormLine, "id" | "analytics" | "kept">, value: string) => {
    setLines((ls) => ls.map((l) => (l.id === id ? { ...l, [field]: value } : l)));
  };

  // Smart Notes : le résultat va dans la ligne en cours de saisie ; rien n'est enregistré ni comptabilisé.
  const amountResult = (line: FormLine, index: number, field: "debit" | "credit") => (
    <InsertResult field={`gl.entry.${field}`} label={tr("gl:journal_entries.montant_de_la_ligne", { field: tr(`gl:journal_entries.${field}`), n: index + 1 })}
      current={line[field]} suffix={currency} onInsert={(text) => updateLine(line.id, field, text.replace(",", "."))} />);

  const totalDebit = lines.reduce((s, l) => s + (parseFloat(l.debit) || 0), 0);
  const totalCredit = lines.reduce((s, l) => s + (parseFloat(l.credit) || 0), 0);
  const isBalanced = totalDebit > 0 && cents(totalDebit) === cents(totalCredit);

  // Recherche et boutons d'état ; les colonnes ajoutent leur tri et leurs filtres.
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (entries as GlEntry[]).filter((e) => (!period || e.entry_date.startsWith(period)) && (filterStatus === "all" || e.status === filterStatus) && (filterSource === "all" || e.source === filterSource)
      && (!q || [e.entry_number, e.piece_number, e.description, glSourceLabel(e.source)].some((v) => v?.toLowerCase().includes(q))))
      .sort((a, b) => b.entry_date.localeCompare(a.entry_date));
  }, [entries, search, period, filterStatus, filterSource]);
  const exporter = (f: ExportFormat, list: GlEntry[], chosen: boolean) => {
    if (partial && !chosen) toast.warning(total && !month ? tr("gl:scope.partial_export", { shown: fmt(listed!.length), total: fmt(total.count) }) : tr("gl:scope.partial_export_unknown"));
    return exportTable(f,
    list.map((e) => ({ piece: e.piece_number ?? "", journal: e.journal_code ?? "", numero: e.entry_number, date: e.entry_date, libelle: e.description ?? "", source: sourceLabel(e.source), statut: entryStatusLabel(e), debit: entryAmount(e, "debit"), credit: entryAmount(e, "credit") })),
    [{ key: "piece", header: tr("gl:journal_entries.n_piece") }, { key: "journal", header: tr("gl:journal_entries.journal") }, { key: "numero", header: tr("gl:journal_entries.reference_interne") }, { key: "date", header: tr("gl:journal_entries.date") }, { key: "libelle", header: tr("gl:journal_entries.libelle") }, { key: "source", header: tr("gl:journal_entries.source") },
      { key: "statut", header: tr("gl:journal_entries.statut") }, { key: "debit", header: tr("gl:journal_entries.debit") }, { key: "credit", header: tr("gl:journal_entries.credit") }], "ecritures-comptables");
  };

  // KPIs
  // WP23 : bornés à l'exercice en cours, calculés par la base sur toutes les écritures (V499), pas sur la liste chargée.
  const fiscalYear = useCurrentFiscalYear();
  const { data: summary, error: summaryError } = useGlEntrySummary(fiscalYear ? { from: fiscalYear.start_date, to: fiscalYear.end_date } : null);
  const kpis = useMemo(() => exactKpis(summary, listed && !truncated && !scope.period ? listed : null, fiscalYear), [summary, listed, truncated, scope.period, fiscalYear]);
  // Nombre exact du mois choisi : lu seulement si même le mois dépasse ce que l'écran charge.
  const month = isMonth(period) ? monthBounds(period) : null;
  const { data: monthSummary } = useGlEntrySummary(month, truncated && !!month);
  const exact = month ? monthSummary : summary;
  const total = exact ? summaryTotal(exact, !!month) : null;
  const kpiScope = fiscalYear ? tr("gl:journal_entries.kpi_exercice", { code: fiscalYear.code }) : tr("gl:journal_entries.kpi_toutes_dates");

  const sourceColors: Record<string, string> = {
    ar_receipt: "bg-primary/10 text-primary",
    ap_payment: "bg-warning/80 text-warning",
    treasury: "bg-success/10 text-success",
    manual: "bg-muted text-muted-foreground",
  };
  const sourceLabel = glSourceLabel;
  const statusLabel = glStatusLabel;
  // Seules les origines présentes dans les écritures de la société sont proposées au filtre.
  const sources = [...new Set([...(summary ?? []), ...entries].map(e => e.source))].sort((a, b) => sourceLabel(a).localeCompare(sourceLabel(b), "fr"));

  const handleSave = async (status: "draft" | "posted") => {
    const ref = entryRef || `JE-${format(new Date(), "yyyyMMdd-HHmmss")}`;
    if (status === "posted") {
      // Même règle que la base (QG002), annoncée avant l'envoi. Un brouillon peut rester incomplet.
      const manque = lines.filter(l => l.account_id).flatMap(l =>
        activeAxes.filter(a => requirementFor(a, l.account_id) === "required" && !l.analytics[a.id])
          .map(a => tr("gl:journal_entries.axe_sur_compte", { axe: a.name, compte: glAccounts.find(g => g.id === l.account_id)?.code })));
      if (manque.length > 0) { toast.error(tr("gl:journal_entries.section_obligatoire_v0", { v0: [...new Set(manque)].join(" ; ") })); return; }
    }
    const values = {
      entry_date: isoDate(entryDate),
      description: entryDesc,
      entry_batch_id: batchId || null,
      status,
      lines: lines.filter(l => l.account_id).map(l => ({
        ...l.kept,
        account_id: l.account_id,
        description: l.label,
        debit: parseFloat(l.debit) || 0,
        credit: parseFloat(l.credit) || 0,
        analytics: l.analytics,
      })),
    };
    try {
      if (editId) {
        await updateEntry.mutateAsync({ ...values, id: editId, revision: loaded.current!.revision });
        navigate(batchId ? entryBatchPath(batchId) : "/journal");
        return;
      }
      await createEntry.mutateAsync({ ...values, entry_number: ref, source: "manual", request_id: requestId.current });
    } catch {
      return; // refus déjà affiché par la mutation ; la saisie reste ouverte
    }
    requestId.current = crypto.randomUUID();
    if (!fromBatch) setShowNewEntry(false);
    const kept = entryDate;
    resetForm();
    setEntryDate(kept); // plusieurs écritures de suite portent souvent la même date
  };

  if (editId && (draftError || !draft || !editable)) {
    return (
      <PageShell>
        <PageHeader title={tr("gl:entries.edit_title", { number: draft?.piece_number ?? "" })} actions={<Button variant="outline" size="sm" onClick={() => setShowNewEntry(false)} className="gap-1.5 text-xs"><ArrowLeft className="w-3.5 h-3.5" /> {tr("gl:entries.back_to_list")}</Button>} />
        {draftError ? <p role="alert" className="text-sm text-destructive">{(draftError as Error).message}</p>
          : !draft ? <p role="status" className="flex justify-center py-12"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></p>
          : <p role="alert" className="text-sm">{tr("gl:entries.not_editable")}</p>}
      </PageShell>
    );
  }

  const formTitle = editId ? tr("gl:entries.edit_title", { number: draft?.piece_number ?? "" }) : tr("gl:journal_entries.nouvelle_ecriture");
  if (showNewEntry) {
    return (
      <PageShell>
        <Breadcrumb items={[{ label: tr("gl:journal_entries.finance"), href: "/" }, { label: "GL", href: "/journal" }, { label: tr("gl:journal_entries.ecritures"), href: "/journal" }, { label: formTitle }]} />

        <PageHeader title={formTitle} description={<p className="text-xs text-muted-foreground">{tr(editId ? "gl:entries.edit_hint" : "gl:journal_entries.saisir_une_ecriture_equilibree_debit_credit")}</p>} actions={fromBatch
          ? <Button asChild variant="outline" size="sm" className="gap-1.5 text-xs"><Link to={entryBatchPath(fromBatch)}><ArrowLeft className="w-3.5 h-3.5" /> {tr("gl:entry_batches.back_to", { number: batch?.batch_number ?? "" })}</Link></Button>
          : <Button variant="outline" size="sm" onClick={() => draft?.entry_batch_id ? navigate(entryBatchPath(draft.entry_batch_id)) : setShowNewEntry(false)} className="gap-1.5 text-xs">
            <X className="w-3.5 h-3.5" /> {tr("gl:journal_entries.annuler")}
          </Button>} />

        {fromBatch && batch && <p role="status" data-testid="je-batch-banner" className="rounded-md border border-border bg-muted/30 px-3 py-2 text-sm">
          <span className="font-mono font-medium">{batch.batch_number}</span> · {batch.description} · {tr("gl:entry_batches.count", { count: Number(batch.entry_count) })}</p>}

        <div className="card-elevated p-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-4">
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
              <Input className="h-9 text-xs" value={entryRef} disabled={!!editId} onChange={(e) => setEntryRef(e.target.value)} placeholder={tr("gl:journal_entries.generee_si_vide")} />
            </label>
            <label>
              <span className="block text-xs font-medium text-foreground mb-1.5 uppercase tracking-wider">{tr("gl:journal_entries.description")}</span>
              <Input className="h-9 text-xs" placeholder={tr("gl:journal_entries.libelle_de_l_ecriture")} value={entryDesc} onChange={(e) => setEntryDesc(e.target.value)} />
            </label>
            <label>
              <span className="block text-xs font-medium text-foreground mb-1.5 uppercase tracking-wider">{tr("gl:transactions.lot_saisie")}</span>
              <select className="h-9 w-full min-w-0 rounded-md border border-input bg-background px-2 text-xs disabled:opacity-70" value={batchId} disabled={!!fromBatch} onChange={(e) => setChosenBatch(e.target.value)}>
                <option value="">{tr("gl:entry_batches.no_batch")}</option>
                {entryBatches.map((b) => <option key={b.id} value={b.id}>{b.batch_number} · {b.description}</option>)}
              </select>
            </label>
          </div>
        </div>

        <div className="card-elevated overflow-hidden">
          <div className="overflow-x-auto">
            <Table mobileColumns={[{ label: tr("gl:journal_entries.compte"), wide: true }, { label: tr("gl:journal_entries.description"), wide: true }, { label: tr("gl:journal_entries.debit") }, { label: tr("gl:journal_entries.credit") }, ...activeAxes.map((a) => ({ label: a.name, wide: true })), { label: "", kind: "actions" }]} aria-label={tr("gl:journal_entries.lignes_de_l_ecriture")} className="w-full text-xs">
              <TableHeader>
                <TableRow className="bg-muted/50 border-b border-border">
                  <TableHead className="text-left py-2.5 px-3 font-medium text-muted-foreground uppercase tracking-wider">{tr("gl:journal_entries.compte")}</TableHead>
                  <TableHead className="text-left py-2.5 px-3 font-medium text-muted-foreground uppercase tracking-wider">{tr("gl:journal_entries.description")}</TableHead>
                  <TableHead className="text-right py-2.5 px-3 font-medium text-muted-foreground uppercase tracking-wider">{tr("gl:journal_entries.debit")}</TableHead>
                  <TableHead className="text-right py-2.5 px-3 font-medium text-muted-foreground uppercase tracking-wider">{tr("gl:journal_entries.credit")}</TableHead>
                  {activeAxes.map(a => (
                    <TableHead key={a.id} className="text-left py-2.5 px-3 font-medium text-muted-foreground uppercase tracking-wider">{a.name}</TableHead>
                  ))}
                  <TableHead className="w-10"></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {lines.map((line, i) => (
                  <TableRow key={line.id} className="border-b border-border/50 hover:bg-muted/20">
                    <TableCell className="py-1.5 px-3">
                      <Select value={line.account_id} onValueChange={(v) => updateLine(line.id, "account_id", v)}>
                        <SelectTrigger aria-label={tr("gl:journal_entries.compte_de_la_ligne")} className="border-0 bg-transparent shadow-none h-8 text-xs"><SelectValue placeholder={tr("gl:journal_entries.compte")} /></SelectTrigger>
                        <SelectContent>{glAccounts.map(a => <SelectItem key={a.id} value={a.id}>{a.code} {tr("gl:journal_entries.texte_2")} {a.name}</SelectItem>)}</SelectContent>
                      </Select>
                    </TableCell>
                    <TableCell className="py-1.5 px-3"><Input aria-label={tr("gl:journal_entries.libelle_de_la_ligne")} className="border-0 bg-transparent shadow-none h-8 text-xs" placeholder={tr("gl:journal_entries.libelle")} value={line.label} onChange={(e) => updateLine(line.id, "label", e.target.value)} /></TableCell>
                    <TableCell className="py-1.5 px-3"><div className="flex items-center gap-1 max-md:flex-col max-md:items-end md:has-[button]:min-w-36"><Input aria-label={tr("gl:journal_entries.debit")} className="border-0 bg-transparent shadow-none h-8 text-xs text-right tabular-nums" placeholder="0" type="number" value={line.debit} onChange={(e) => updateLine(line.id, "debit", e.target.value)} />{amountResult(line, i, "debit")}</div></TableCell>
                    <TableCell className="py-1.5 px-3"><div className="flex items-center gap-1 max-md:flex-col max-md:items-end md:has-[button]:min-w-36"><Input aria-label={tr("gl:journal_entries.credit")} className="border-0 bg-transparent shadow-none h-8 text-xs text-right tabular-nums" placeholder="0" type="number" value={line.credit} onChange={(e) => updateLine(line.id, "credit", e.target.value)} />{amountResult(line, i, "credit")}</div></TableCell>
                    {activeAxes.map(axis => {
                      const need = requirementFor(axis, line.account_id);
                      return (
                        <TableCell key={axis.id} className="py-1.5 px-3">
                          <select
                            aria-label={tr("gl:journal_entries.axis_line", { axis: axis.name, line: line.id })}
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
                        </TableCell>
                      );
                    })}
                    <TableCell className="py-1.5 px-3 text-center"><Button aria-label={tr("gl:journal_entries.supprimer_la_ligne")} variant="ghost" size="icon" className="h-7 w-7 text-muted-foreground hover:text-destructive" onClick={() => removeRow(line.id)}><Trash2 className="w-3.5 h-3.5" /></Button></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <div className="p-3 border-t border-border">
            <Button variant="outline" size="sm" onClick={addRow} className="gap-1.5 text-xs h-8"><Plus className="w-3.5 h-3.5" /> {tr("gl:journal_entries.ajouter_une_ligne")}</Button>
          </div>
        </div>

        {/* Validation Footer */}
        <div className="card-elevated p-4">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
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
              <Button variant="outline" size="sm" className="text-xs" disabled={saving || !canEnter} onClick={() => handleSave("draft")}>{tr("gl:journal_entries.enregistrer_en_brouillon")}</Button>
              <Button size="sm" disabled={!isBalanced || saving || !canEnter || !canPost} title={canPost ? undefined : tr("gl:scope.missing_post_right")} className="text-xs gap-1.5" onClick={() => handleSave("posted")}>
                {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />} {tr("gl:journal_entries.comptabiliser")}
              </Button>
              {ready && !canEnter ? <span className="text-xs text-muted-foreground">{tr("gl:scope.missing_entry_right")}</span> : ready && !canPost && <MissingRight />}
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
          {canEnter && <Button size="sm" onClick={() => setShowNewEntry(true)} className="gap-1.5 text-xs h-8"><Plus className="w-3.5 h-3.5" /> {tr("gl:journal_entries.nouvelle_ecriture")}</Button>}
        </div>} />

      {/* KPIs (WP23) : chaque tuile porte sa définition. */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4" data-testid="gl-dashboard-kpis">
        {[
          { key: "posted", label: tr("gl:journal_entries.ecritures_comptabilisees"), value: kpis ? fmt(kpis.posted) : "—", def: tr("gl:journal_entries.kpi_def_posted", { scope: kpiScope }) },
          { key: "drafts", label: tr("gl:journal_entries.ecritures_en_brouillon"), value: kpis ? fmt(kpis.drafts) : "—", def: tr("gl:journal_entries.kpi_def_drafts"), warn: !!kpis?.drafts },
          { key: "movements", label: tr("gl:journal_entries.kpi_mouvements"), value: kpis ? fmt(kpis.movements) : "—", unit: kpis ? currency : undefined, def: tr("gl:journal_entries.kpi_def_movements", { scope: kpiScope }) },
          { key: "reversed", label: tr("gl:journal_entries.kpi_contre_passees"), value: kpis ? fmt(kpis.reversed) : "—", def: tr("gl:journal_entries.kpi_def_reversed", { scope: kpiScope }) },
        ].map((k) => (
          <div key={k.key} className="card-elevated p-4" title={k.def} data-testid={`gl-kpi-${k.key}`}>
            <p className="text-[10px] uppercase tracking-wider text-muted-foreground font-medium">{k.label}</p>
            <p className={cn("text-xl font-semibold tabular-nums mt-1", k.warn && "text-warning")}>{k.value}{k.unit && <span className="text-xs font-normal text-muted-foreground"> {k.unit}</span>}</p>
            <p className="text-[10px] text-muted-foreground mt-1">{kpiScope}</p>
          </div>
        ))}
      </div>

      {summaryError && <p role="alert" className="text-sm text-destructive">{tr("gl:scope.summary_failed", { message: (summaryError as Error).message })}</p>}

      {/* Main Table with Filters + Detail Panel */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className={cn("space-y-4", selectedEntry ? "lg:col-span-2" : "lg:col-span-3")}>
          <div className="card-elevated">
            {/* Search + Filters */}
            <div className="p-3 border-b border-border flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground" />
                <input aria-label={tr("gl:journal_entries.rechercher_par_piece_libelle_origine")} type="text" placeholder={tr("gl:journal_entries.rechercher_par_piece_libelle_origine")} value={search} onChange={e => { setSearch(e.target.value); }}
                  className="w-full h-8 pl-8 pr-3 rounded-md border border-input bg-background text-sm focus:outline-none focus:ring-1 focus:ring-ring" />
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <Filter className="w-3 h-3 text-muted-foreground" />
                {(["all", "draft", "posted", "reversed"] as const).map(s => (
                  <Button variant="ghost" type="button" key={s} aria-pressed={filterStatus === s} onClick={() => { setFilterStatus(s); }}
                    className={cn("h-7 px-2.5 rounded text-xs font-medium transition-colors",
                      filterStatus === s ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground hover:bg-accent"
                    )}>{s === "all" ? tr("gl:journal_entries.tous_les_statuts") : statusLabel(s)}</Button>
                ))}
              </div>
              <select aria-label={tr("gl:journal_entries.origine")} value={filterSource} onChange={e => { setFilterSource(e.target.value); }}
                className="h-8 max-w-full rounded-md border border-input bg-background px-2 text-xs">
                <option value="all">{tr("gl:journal_entries.toutes_les_origines")}</option>
                {sources.map(s => <option key={s} value={s}>{sourceLabel(s)}</option>)}
              </select>
              <Input aria-label={tr("gl:scope.month")} type="month" className="h-8 w-48 text-xs max-md:min-h-11" value={period} onChange={(e) => setPeriod(e.target.value)} />
            </div>

          </div>
          {!isLoading && !loadError && truncated && <EntryScopeNotice shown={listed?.length ?? 0} total={total} currency={currency} canPickMonth={!month}
            search={searchScope ? { pending: found.isPending, error: found.error as Error | null, found: found.data?.length ?? 0, capped: searchCapped } : null} />}
          {isLoading ? <p role="status" className="flex justify-center py-12"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></p>
            : loadError ? <p role="alert" className="p-6 text-center text-sm text-destructive">{(loadError as Error).message}</p>
            : <GlEntryList id="gl-journal" rows={filtered} currency={currency} label={tr("gl:journal_entries.ecritures_comptables")} empty={tr("gl:journal_entries.aucune_ecriture")}
                scope={`${filterStatus}|${filterSource}|${period}|${search}`} withLot={false} compact={!!selectedEntry} activeId={selectedEntry?.id} rowTestId="gl-journal-row"
                onOpen={(e) => setSelectedEntry(entries.find((x) => x.id === e.id) ?? null)}
                tools={(grid, chosen) => <ExportMenu variant="outline" size="sm" className="ml-auto gap-1.5 text-xs h-8" data-testid="btn-export-csv" onPick={(f) => exporter(f, chosen.length ? chosen : grid.rows, chosen.length > 0)}><Download className="w-3.5 h-3.5" /> {tr("gl:journal_entries.exporter")}</ExportMenu>} />}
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
                        <AlertDialogAction onClick={() => reverseEntry.mutate({ entryId: selectedEntry.id, reverseDate: reversalDate(selectedEntry.entry_date) })}>{tr("gl:journal_entries.contre_passer")}</AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                )}
                {(canEnter || canPost) && isPostableDraft(selectedEntry as GlEntry) && (
                  <Button size="sm" className="h-7 text-[11px] gap-1" data-testid="je-post" disabled={postEntries.isPending || !canPost} title={canPost ? undefined : tr("gl:scope.missing_post_right")} onClick={() => void postDraft(selectedEntry)}>
                    {postEntries.isPending ? <Loader2 className="w-3 h-3 animate-spin" /> : <Check className="w-3 h-3" />} {tr("gl:entries.post_draft")}
                  </Button>
                )}
                {canEnter && !canPost && isPostableDraft(selectedEntry as GlEntry) && <MissingRight />}
                <DraftEntryActions entry={selectedEntry as GlEntry} onLeave={() => setSelectedEntry(null)} />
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
                {entryBatches.filter((b) => b.id === selectedEntry.entry_batch_id).map((b) => <div key={b.id} className="col-span-1 sm:col-span-2"><p className="text-[10px] uppercase tracking-wider text-muted-foreground">{tr("gl:transactions.lot_saisie")}</p>
                  <Link className="text-sm text-primary underline-offset-2 hover:underline" to={entryBatchPath(b.id)}>{b.batch_number} · {b.description}</Link></div>)}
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
