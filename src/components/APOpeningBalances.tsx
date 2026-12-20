/*
 * Reprise des dettes fournisseurs (V330, BL-PRC-11, option A) : les factures non réglées à la date de reprise
 * deviennent des pièces ouvertes, réglables et lettrables, SANS écriture ; le 401 vient du solde d'ouverture du
 * grand livre. Le rapprochement montre la balance âgée à la date de reprise face au compte fournisseurs.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Download, FileUp, Loader2, Eye, XCircle, CheckCircle, AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { StatusBadge } from "@/components/StatusBadge";
import { useMyAccess } from "@/hooks/use-my-access";
import { useBaseCurrency } from "@/hooks/use-exchange-rates";
import { useAPAging, useAPGeneralSettings, useAPPayableLedger } from "@/hooks/use-ap-data";
import {
  useAPOpeningBatches, useAPOpeningBatchInvoices, useCancelAPOpeningBatch, useGlOpeningReference, useImportAPOpening,
  type APOpeningBatch, type APOpeningResult,
} from "@/hooks/use-ap-opening";
import {
  AP_OPENING_TEMPLATE_HEADERS, apOpeningFileIssues, apOpeningRows, apOpeningSummary, detectAPOpeningColumns, missingAPOpeningColumns,
  openingDateAllowed, openingGap, type APOpeningRow,
} from "@/lib/ap-opening";
import { readTableFile, TABLE_FILE_ACCEPT } from "@/lib/table-file";
import { exportToXLSX } from "@/lib/xlsx";
import { dateFr } from "@/lib/document-pdf";
import { appPrompt } from "@/lib/app-dialogs";
import { GlOpeningConcordance } from "@/components/GlOpeningConcordance";

const nf = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 2 });
const today = () => new Date().toISOString().slice(0, 10);

function errorText(e: unknown) {
  return (e as { message?: string })?.message || "Reprise refusée";
}

export function APOpeningBalances() {
  const base = useBaseCurrency();
  const money = (n: number) => `${nf.format(n)} ${base}`;
  const { data: access } = useMyAccess();
  const canImport = Boolean(access?.permissions.includes("ap.opening_import"));
  const [cutoff, setCutoff] = useState(today());
  // C-1 : la date proposée est celle des soldes repris au grand livre (veille de l'exercice), tant que
  // l'utilisateur n'a pas choisi la sienne ; sans reprise GL, aujourd'hui.
  const [cutoffChosen, setCutoffChosen] = useState(false);
  const { data: glRef = null, isError: glRefUnreadable } = useGlOpeningReference();
  // V393 : date imposée par la reprise GL (paramètre AP « opening_date_from_gl », actif par défaut).
  const { data: apGeneral } = useAPGeneralSettings();
  const dateImposed = Boolean(glRef) && apGeneral?.opening_date_from_gl !== false;
  const dateRefused = dateImposed && !openingDateAllowed(cutoff, glRef?.balanceDate ?? null);
  useEffect(() => { if (glRef && !cutoffChosen) setCutoff(glRef.balanceDate); }, [glRef, cutoffChosen]);
  const [fileName, setFileName] = useState("");
  const [rows, setRows] = useState<APOpeningRow[]>([]);
  const [missing, setMissing] = useState<string[]>([]);
  const [issues, setIssues] = useState<string[]>([]);
  const [result, setResult] = useState<APOpeningResult | null>(null);
  const [opened, setOpened] = useState<APOpeningBatch | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const importer = useImportAPOpening();
  const cancel = useCancelAPOpeningBatch();
  const { data: batches = [], isPending: loadingBatches } = useAPOpeningBatches();
  const { data: aging = [] } = useAPAging(cutoff);
  const { data: ledger = 0 } = useAPPayableLedger(cutoff);
  const summary = useMemo(() => apOpeningSummary(rows), [rows]);
  const agingTotal = useMemo(() => aging.reduce((s, r) => s + Number(r.outstanding), 0), [aging]);
  const { gap, balanced } = openingGap(agingTotal, Number(ledger));

  const template = () => {
    const blank: Record<string, string> = Object.fromEntries(AP_OPENING_TEMPLATE_HEADERS.map((h) => [h, ""]));
    exportToXLSX([blank], AP_OPENING_TEMPLATE_HEADERS.map((h, i) => ({ key: h, header: h, width: i === 0 ? 30 : 16 })),
      "modele-reprise-dettes-fournisseurs", "Dettes fournisseurs");
  };

  const pick = async (f: File | undefined) => {
    setResult(null);
    if (!f) return;
    try {
      const t = await readTableFile(f);
      const m = detectAPOpeningColumns(t.headers);
      setFileName(t.name);
      setMissing(missingAPOpeningColumns(m));
      setIssues(apOpeningFileIssues(t.records, m));
      setRows(apOpeningRows(t.records, m));
    } catch {
      toast.error("Fichier illisible : utilisez le modèle Excel ou un CSV");
    } finally {
      if (fileInput.current) fileInput.current.value = "";
    }
  };

  const run = () => importer.mutate({ cutoffDate: cutoff, fileName, rows }, {
    onSuccess: (r) => {
      setResult(r);
      if (!r.ok) toast.error(`Fichier refusé : ${r.anomalies.length} anomalie(s), rien n'a été repris`);
      else if (r.created === 0) toast.info(`Rien de nouveau : ${r.skipped} facture(s) déjà reprise(s)`);
      else {
        toast.success(`${r.created} facture(s) reprise(s)${r.skipped ? `, ${r.skipped} déjà présente(s)` : ""}`);
        setRows([]); setFileName("");
      }
    },
    onError: (e) => toast.error(errorText(e)),
  });

  const cancelBatch = async (b: APOpeningBatch) => {
    const reason = await appPrompt(`Motif d'annulation du lot ${b.batch_number} (ses factures seront supprimées)`);
    if (reason === null) return;
    cancel.mutate({ batchId: b.id, reason }, {
      onSuccess: () => toast.success(`Lot ${b.batch_number} annulé`),
      onError: (e) => toast.error(errorText(e)),
    });
  };

  return (
    <div className="space-y-4" data-testid="ap-opening">
      <div className="rounded-md border border-border bg-card p-4 space-y-3">
        <div>
          <h2 className="text-sm font-semibold text-foreground">Reprise des dettes fournisseurs</h2>
          <p className="text-xs text-muted-foreground mt-1">
            Une ligne par facture non réglée à la date de reprise, avec son reste dû. Aucune écriture n'est passée :
            le compte fournisseurs vient du solde d'ouverture du grand livre. Un fichier déjà repris ne crée rien.
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1">
            <Label htmlFor="ap-opening-cutoff">Date de reprise</Label>
            <Input id="ap-opening-cutoff" type="date" className="h-9 w-44" value={cutoff} onChange={(e) => { setCutoffChosen(true); setCutoff(e.target.value); }} />
            {glRefUnreadable && (
              <p className="text-[11px] text-warning max-w-xs" data-testid="ap-opening-gl-date-hidden">
                Date des soldes repris au grand livre illisible : vérifiez-la auprès du comptable.
              </p>
            )}
            {glRef && (
              <p className="text-[11px] text-muted-foreground" data-testid="ap-opening-gl-date">
                Soldes repris au grand livre au {dateFr(glRef.balanceDate)}
                {cutoff !== glRef.balanceDate && (
                  <button type="button" className="ml-1 text-primary underline" onClick={() => { setCutoffChosen(false); setCutoff(glRef.balanceDate); }}>
                    reprendre cette date
                  </button>
                )}
              </p>
            )}
            {dateRefused && (
              <p className="text-[11px] text-destructive max-w-xs" data-testid="ap-opening-date-refused">
                Date refusée : la reprise des dettes se fait à la date des soldes du grand livre ou au lendemain.
              </p>
            )}
          </div>
          <Button variant="outline" size="sm" onClick={template}><Download className="w-4 h-4 mr-1" />Modèle (Excel)</Button>
          <input ref={fileInput} type="file" accept={TABLE_FILE_ACCEPT} className="hidden" aria-label="Fichier des dettes fournisseurs"
            onChange={(e) => pick(e.target.files?.[0])} />
          <Button variant="outline" size="sm" disabled={!canImport} title={canImport ? undefined : "Droit requis : Reprendre les dettes fournisseurs"}
            onClick={() => fileInput.current?.click()}>
            <FileUp className="w-4 h-4 mr-1" />Choisir le fichier
          </Button>
        </div>

        {fileName && (
          <div className="rounded-md border border-border p-3 text-sm space-y-2" data-testid="ap-opening-preview">
            <p><span className="font-medium">{fileName}</span> : {summary.count} facture(s), {summary.suppliers} fournisseur(s), {money(summary.total)}</p>
            {missing.length > 0 ? (
              <p className="text-destructive text-xs">Colonnes non reconnues : {missing.join(", ")}. Reprenez les en-têtes du modèle.</p>
            ) : issues.length > 0 ? (
              <ul className="text-destructive text-xs list-disc pl-4 space-y-0.5" data-testid="ap-opening-file-issues">
                {issues.map((x, i) => <li key={i}>{x}</li>)}
              </ul>
            ) : (
              <Button size="sm" disabled={!canImport || importer.isPending || summary.count === 0 || dateRefused} onClick={run}>
                {importer.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : "Reprendre les factures"}
              </Button>
            )}
          </div>
        )}

        {result && !result.ok && (
          <div className="rounded-md border border-destructive/40 p-3" data-testid="ap-opening-anomalies">
            <p className="text-sm font-medium text-destructive flex items-center gap-1"><AlertTriangle className="w-4 h-4" />Fichier refusé, rien n'a été repris. Corrigez ces lignes :</p>
            <Table>
              <TableHeader><TableRow><TableHead className="w-20">Ligne</TableHead><TableHead>Anomalie</TableHead></TableRow></TableHeader>
              <TableBody>
                {result.anomalies.map((a, i) => (
                  <TableRow key={i}><TableCell className="tabular-nums">{a.line}</TableCell><TableCell>{a.message}</TableCell></TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </div>

      <div className="rounded-md border border-border bg-card p-4 space-y-2" data-testid="ap-opening-reconciliation">
        <h3 className="text-xs font-semibold text-foreground">Rapprochement au {dateFr(cutoff)}</h3>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
          <div><p className="text-xs text-muted-foreground">Balance âgée fournisseurs</p><p className="font-semibold tabular-nums">{money(agingTotal)}</p></div>
          <div><p className="text-xs text-muted-foreground">Compte fournisseurs (grand livre)</p><p className="font-semibold tabular-nums">{money(Number(ledger))}</p></div>
          <div>
            <p className="text-xs text-muted-foreground">Écart</p>
            <p className={`font-semibold tabular-nums flex items-center gap-1 ${balanced ? "text-success" : "text-warning"}`}>
              {balanced ? <CheckCircle className="w-4 h-4" /> : <AlertTriangle className="w-4 h-4" />}{money(gap)}
            </p>
          </div>
        </div>
        {!balanced && (
          <p className="text-xs text-muted-foreground">
            Un écart positif signifie que le solde d'ouverture du compte fournisseurs n'est pas encore chargé (ou incomplet) au grand livre.
          </p>
        )}
      </div>

      {/* C-1 (V369) : concordance du 401 repris au grand livre avec ces factures, seulement s'il y a une reprise GL
          (sans module GL ni reprise, il n'y a rien à concorder). Le grand livre ne la contrôle qu'à la
          validation de sa reprise : une reprise des dettes faite après n'est que signalée ici. */}
      {canImport && glRef && <GlOpeningConcordance balanceDate={glRef.balanceDate} importId={glRef.importId} />}

      <div className="rounded-md border border-border bg-card p-4 space-y-2">
        <h3 className="text-xs font-semibold text-foreground">Lots de reprise</h3>
        {loadingBatches ? <Loader2 className="w-4 h-4 animate-spin" /> : batches.length === 0 ? (
          <p className="text-sm text-muted-foreground">Aucune reprise pour l'instant.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Lot</TableHead><TableHead>Date de reprise</TableHead><TableHead>Fichier</TableHead>
                <TableHead className="text-right">Factures</TableHead><TableHead className="text-right">Repris</TableHead>
                <TableHead className="text-right">Reste dû</TableHead><TableHead>État</TableHead><TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {batches.map((b) => (
                <TableRow key={b.id}>
                  <TableCell className="font-medium">{b.batch_number}</TableCell>
                  <TableCell>{dateFr(b.cutoff_date)}</TableCell>
                  <TableCell className="max-w-[12rem] truncate">{b.file_name ?? "—"}</TableCell>
                  <TableCell className="text-right tabular-nums">{b.item_count}</TableCell>
                  <TableCell className="text-right tabular-nums">{money(Number(b.total_amount))}</TableCell>
                  <TableCell className="text-right tabular-nums">{money(Number(b.outstanding))}</TableCell>
                  <TableCell><StatusBadge status={b.status === "imported" ? "open" : "cancelled"} label={b.status === "imported" ? "Reprise" : "Annulée"} /></TableCell>
                  <TableCell className="whitespace-nowrap">
                    <Button variant="ghost" size="sm" onClick={() => setOpened(b)} aria-label={`Voir le lot ${b.batch_number}`}><Eye className="w-4 h-4" /></Button>
                    {b.status === "imported" && canImport && (
                      <Button variant="ghost" size="sm" onClick={() => cancelBatch(b)} aria-label={`Annuler le lot ${b.batch_number}`}><XCircle className="w-4 h-4" /></Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </div>

      <BatchDialog batch={opened} onClose={() => setOpened(null)} money={money} />
    </div>
  );
}

function BatchDialog({ batch, onClose, money }: { batch: APOpeningBatch | null; onClose: () => void; money: (n: number) => string }) {
  const { data: invoices = [], isPending } = useAPOpeningBatchInvoices(batch?.id ?? null);
  return (
    <Dialog open={Boolean(batch)} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-3xl">
        <DialogHeader><DialogTitle>Lot {batch?.batch_number}</DialogTitle></DialogHeader>
        {batch?.status === "cancelled" ? (
          <p className="text-sm text-muted-foreground">Lot annulé le {dateFr((batch.cancelled_at ?? "").slice(0, 10))} : {batch.cancel_reason}</p>
        ) : isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Fournisseur</TableHead><TableHead>Facture</TableHead><TableHead>Date</TableHead><TableHead>Échéance</TableHead>
                <TableHead className="text-right">Repris</TableHead><TableHead className="text-right">Reste dû</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {invoices.map((i) => (
                <TableRow key={i.id}>
                  <TableCell>{i.supplier_name}</TableCell>
                  <TableCell className="font-medium">{i.invoice_number}</TableCell>
                  <TableCell>{dateFr(i.invoice_date)}</TableCell>
                  <TableCell>{dateFr(i.due_date)}</TableCell>
                  <TableCell className="text-right tabular-nums">{money(Number(i.total))}</TableCell>
                  <TableCell className="text-right tabular-nums">{money(Number(i.total) - Number(i.amount_paid))}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </DialogContent>
    </Dialog>
  );
}
