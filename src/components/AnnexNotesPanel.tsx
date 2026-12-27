import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useEffect, useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { DocumentPrintButtons } from "@/components/DocumentDetail";
import { useFiscalStartMonth, useGlDocumentSettings } from "@/hooks/use-gl-books";
import { fiscalStart, printSignatures } from "@/lib/gl-books";
import { dateFr } from "@/lib/document-pdf";
import { useTenantCurrency } from "@/hooks/use-tenant-currency";
import { cn } from "@/lib/utils";
import { useMyAccess } from "@/hooks/use-my-access";
import { groupAnnexLines, useAnnexNoteLines, useAnnexNotes, useAnnexNoteTexts, type AnnexNote } from "@/hooks/use-annex-notes";
import { shiftStatementDate } from "@/lib/financial-statement-period";

import { tr } from "@/i18n";
import { formatDate, formatNumber } from "@/lib/locale-format";
/*
 * Notes annexes (V123) : chiffres calculés par la base à partir du grand livre (référentiel de rubriques en données),
 * commentaire rédigé par la société pour la date d'arrêté. Référentiel à valider par l'expert-comptable.
 */
const fmt = (n: number) => formatNumber(Number(n || 0), { minimumFractionDigits: 0, maximumFractionDigits: 2 });

export function AnnexNotesPanel() {
  const notes = useAnnexNotes();
  // Exercice en cours selon le mois d'ouverture de la société (tenants.fiscal_year_start).
  const { data: startMonth } = useFiscalStartMonth();
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  useEffect(() => {
    if (!startMonth || from) return;
    const start = fiscalStart(new Date().toISOString().slice(0, 10), startMonth);
    const end = new Date(Date.UTC(Number(start.slice(0, 4)) + 1, Number(start.slice(5, 7)) - 1, 0)).toISOString().slice(0, 10);
    setFrom(start); setTo(end);
  }, [startMonth, from]);
  const [selected, setSelected] = useState<string | null>(null);
  useEffect(() => { if (!selected && notes.data?.length) setSelected(notes.data[0].code); }, [notes.data, selected]);
  const note = notes.data?.find((n) => n.code === selected) ?? null;
  return (
    <section aria-label={tr("gl:annex_notes.notes_annexes")} className="space-y-3" data-testid="annex-notes">
      <div className="flex flex-wrap items-end gap-3 bg-card border border-border rounded-lg p-3">
        <div className="space-y-1"><Label className="text-xs" htmlFor="annex-from">{tr("gl:annex_notes.du")}</Label>
          <Input id="annex-from" type="date" className="h-8 text-xs w-40" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
        <div className="space-y-1"><Label className="text-xs" htmlFor="annex-to">{tr("gl:annex_notes.au_date_d_arrete")}</Label>
          <Input id="annex-to" type="date" className="h-8 text-xs w-40" value={to} onChange={(e) => setTo(e.target.value)} /></div>
        <p className="text-[11px] text-muted-foreground flex-1 min-w-[240px]">{tr("gl:annex_notes.chiffres_calcules_sur_les_ecritures_validees_le")}</p>
      </div>
      {notes.isLoading ? <Loader2 className="w-5 h-5 animate-spin" /> : (
        <div className="grid gap-3 md:grid-cols-[220px_1fr]">
          <nav className="bg-card border border-border rounded-lg p-2 space-y-0.5" aria-label={tr("gl:annex_notes.liste_des_notes")}>
            {(notes.data ?? []).map((n) => (
              <Button variant="ghost" key={n.code} type="button" onClick={() => setSelected(n.code)} data-testid={`annex-note-${n.code}`}
                aria-current={n.code === selected ? "true" : undefined}
                className={cn("h-auto w-full justify-start whitespace-normal text-left text-xs px-2 py-1.5 rounded", n.code === selected ? "bg-primary/10 text-primary font-medium" : "hover:bg-muted")}>
                {tr("gl:annex_notes.note")} {n.code} — {n.title}
              </Button>
            ))}
          </nav>
          {note && <NoteDetail key={note.code} note={note} from={from} to={to} />}
        </div>
      )}
    </section>
  );
}

function NoteDetail({ note, from, to }: { note: AnnexNote; from: string; to: string }) {
  const currency = useTenantCurrency();
  const { data: settings } = useGlDocumentSettings();
  const lines = useAnnexNoteLines(note.kind === "text" ? null : note.code, from, to);
  const prior = useAnnexNoteLines(note.kind === "flow" ? note.code : null, shiftStatementDate(from, -1), shiftStatementDate(to, -1));
  const { query: texts, save } = useAnnexNoteTexts(to);
  const access = useMyAccess();
  const canWrite = access.data?.permissions.includes("accounting.annex") ?? false;
  const saved = texts.data?.find((t) => t.note_code === note.code)?.body ?? "";
  const [body, setBody] = useState(saved);
  useEffect(() => setBody(saved), [saved]);
  const { groups, total } = useMemo(() => groupAnnexLines(lines.data ?? []), [lines.data]);
  const priorByGroup = useMemo(() => new Map(groupAnnexLines(prior.data ?? []).groups.map((g) => [g.code, g.closing])), [prior.data]);
  const priorTotal = useMemo(() => groupAnnexLines(prior.data ?? []).total.closing, [prior.data]);
  const isBalance = note.kind === "balance";
  const title = tr("gl:annex_notes.note_code_title", { code: note.code, title: note.title });

  const printable = () => ({
    title, fileName: `note-annexe-${note.code.toLowerCase()}`, amountInWords: false, currency,
    subtitle: tr("gl:annex_notes.periode_du_v0_au_v1_montants_en", { v0: dateFr(from), v1: dateFr(to), currency: currency }),
    header: [[tr("gl:annex_notes.note"), note.code], [tr("gl:annex_notes.arrete_au"), dateFr(to)], [tr("gl:annex_notes.devise"), currency]] as [string, string][],
    signatures: printSignatures(settings, "report"),
    columns: isBalance
      ? [{ label: tr("gl:annex_notes.rubrique") }, { label: tr("gl:annex_notes.ouverture"), align: "right" as const }, { label: tr("gl:annex_notes.augmentations"), align: "right" as const }, { label: tr("gl:annex_notes.diminutions"), align: "right" as const }, { label: tr("gl:annex_notes.cloture"), align: "right" as const }]
      : note.kind === "flow" ? [{ label: tr("gl:annex_notes.rubrique") }, { label: tr("gl:annex_notes.exercice"), align: "right" as const }, { label: "N-1", align: "right" as const }] : [{ label: tr("gl:annex_notes.note") }],
    rows: note.kind === "text" ? [] : groups.map((g) => isBalance
      ? [g.label, fmt(g.opening), fmt(g.increase), fmt(g.decrease), fmt(g.closing)]
      : [g.label, fmt(g.closing), fmt(priorByGroup.get(g.code) ?? 0)]),
    footer: note.kind === "text" ? [] : [[tr("gl:annex_notes.total"), fmt(total.closing), true]] as [string, string, boolean?][],
    notes: body || null,
  });

  const heads = isBalance ? [tr("gl:annex_notes.ouverture"), tr("gl:annex_notes.augmentations"), tr("gl:annex_notes.diminutions"), tr("gl:annex_notes.cloture")]
    : [tr("gl:annex_notes.exercice"), tr("gl:annex_notes.n_1")];
  const amounts = (v: { opening: number; increase: number; decrease: number; closing: number }, prior: number | null) =>
    (isBalance ? [v.opening, v.increase, v.decrease, v.closing] : [v.closing, prior]).map((n, k) => <TableCell key={k} className="p-2 text-right tabular-nums">{n == null ? "" : fmt(n)}</TableCell>);
  return (
    <div className="min-w-0 bg-card border border-border rounded-lg p-3 space-y-3" data-testid={`annex-detail-${note.code}`}>
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-semibold flex-1 min-w-0 break-words">{title}</h3>
        <DocumentPrintButtons testId={`annex-print-${note.code}`} build={printable} />
      </div>
      {note.guidance && <p className="text-[11px] text-muted-foreground">{note.guidance}</p>}
      {note.kind !== "text" && (lines.isLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : lines.error
        ? <p className="text-xs text-destructive" role="alert">{(lines.error as Error).message}</p>
        : groups.length === 0 ? <p className="text-xs text-muted-foreground" data-testid="annex-empty">{tr("gl:annex_notes.aucun_mouvement_ni_solde_sur_les_comptes")}</p> : (
        <div className="min-w-0">
          <Table mobileColumns={[{ label: tr("gl:annex_notes.rubrique_compte"), kind: "primary" }, ...heads.map((label) => ({ label }))]} aria-label={title} className="w-full text-xs" data-testid="annex-table">
            <TableHeader><TableRow className="bg-muted/30 text-muted-foreground">
              <TableHead className="h-auto p-2 text-left">{tr("gl:annex_notes.rubrique_compte")}</TableHead>
              {heads.map((h) => <TableHead key={h} className="h-auto p-2 text-right">{h}</TableHead>)}
            </TableRow></TableHeader>
            <TableBody>
              {groups.flatMap((g) => [
                <TableRow key={g.code} className="border-t border-border bg-muted/10 font-medium" data-testid="annex-group"><TableCell className="p-2">{g.label}</TableCell>{amounts(g, priorByGroup.get(g.code) ?? 0)}</TableRow>,
                ...g.accounts.map((a) => <TableRow key={`${g.code}-${a.account_code}`} className="text-muted-foreground"><TableCell className="py-1 pl-6 pr-2 max-md:pl-0">{a.account_code} — {a.account_name}</TableCell>{amounts(a, null)}</TableRow>),
              ])}
              <TableRow className="border-t-2 border-border font-semibold" data-testid="annex-total"><TableCell className="p-2">{tr("gl:annex_notes.total")}</TableCell>{amounts(total, priorTotal)}</TableRow>
            </TableBody>
          </Table>
        </div>
      ))}
      <div className="space-y-1">
        <Label className="text-xs" htmlFor={`annex-text-${note.code}`}>{tr("gl:annex_notes.commentaire_de_la_note_arrete_au")} {formatDate(to)})</Label>
        <Textarea id={`annex-text-${note.code}`} rows={note.kind === "text" ? 8 : 3} value={body} maxLength={20000}
          disabled={!canWrite} onChange={(e) => setBody(e.target.value)}
          placeholder={canWrite ? tr("gl:annex_notes.methodes_evenements_significatifs_precisions_sur") : tr("gl:annex_notes.redaction_reservee_au_droit_rediger_les_notes")} />
        {canWrite && <Button size="sm" className="h-7 text-xs" disabled={save.isPending || body === saved}
          onClick={() => save.mutate({ code: note.code, body })} data-testid={`annex-save-${note.code}`}>{tr("gl:annex_notes.enregistrer_le_commentaire")}</Button>}
      </div>
    </div>
  );
}
