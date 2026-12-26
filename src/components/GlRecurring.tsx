import { useMemo, useState } from "react";
import { Loader2, Pencil, Play, Plus, Search, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { SidePanelContent } from "@/components/ui/side-panel";
import { Dialog, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { amount, day, LedgerList } from "@/components/ledger-grid";
import { StatusBadge } from "@/components/StatusBadge";
import { useMyAccess } from "@/hooks/use-my-access";
import { useGlAccountOptions } from "@/hooks/use-accounting-setup";
import {
  useRecurringEntries, useRecurringRuns, useRunRecurring, useSaveRecurringEntry,
  type RecurringEntry, type RecurringInput, type RecurringResult,
} from "@/hooks/use-gl-recurring";
import { FREQUENCY_LABELS, lineIssues, reversalDate, upcomingDates, type Frequency, type RecurringLine } from "@/lib/gl-recurring";

import { tr } from "@/i18n";
import { formatDate, formatNumber } from "@/lib/locale-format";
import { lazyValue } from "@/i18n/lazy-value";
const fmt = (n: number) => formatNumber(n, { maximumFractionDigits: 2 });
const dateFr = (iso: string | null) => formatDate(iso);
const today = () => new Date().toISOString().slice(0, 10);
const num = (s: string) => Number(String(s).replace(/\s/g, "").replace(",", ".")) || 0;
const ACTION: Record<RecurringResult["action"], { status: string; label: string }> = lazyValue(() => ({
  generate: { status: "info", label: tr("gl:recurring.ecriture") },
  reverse: { status: "success", label: tr("gl:recurring.extourne") },
  waiting: { status: "warning", label: tr("gl:recurring.en_attente") },
}));

const blank = (): RecurringInput => ({
  code: "", description: "", frequency: "monthly", day_of_month: 31, start_date: today(), end_date: null,
  auto_reverse: false, active: true,
  lines: [{ account_id: "", description: "", debit: 0, credit: 0 }, { account_id: "", description: "", debit: 0, credit: 0 }],
});

const next = (t: RecurringEntry) => (t.next_run_date ? dateFr(t.next_run_date) : tr("gl:recurring.termine"));
const reversed = (t: RecurringEntry) => (t.auto_reverse ? tr("gl:recurring.oui") : tr("gl:recurring.non"));
const activeLabel = (t: RecurringEntry) => (t.active ? tr("gl:recurring.actif") : tr("gl:recurring.suspendu"));
const reversalPiece = (r: { reversal_piece_number: string | null; reverse_on: string | null }) => r.reversal_piece_number ?? (r.reverse_on ? tr("gl:recurring.a_venir") : "—");

/**
 * Écritures d'abonnement et extournes automatiques (V365). On simule d'abord : la simulation n'écrit rien ;
 * la génération passe ensuite par la saisie standard (droits, approbation) et ne crée jamais deux fois la même écriture.
 */
export function GlRecurring() {
  const { data: access } = useMyAccess();
  const can = (access?.permissions ?? []).includes("accounting.recurring");
  const templates = useRecurringEntries();
  const runs = useRecurringRuns();
  const run = useRunRecurring();
  const [upTo, setUpTo] = useState(today());
  const [preview, setPreview] = useState<{ upTo: string; rows: RecurringResult[] } | null>(null);
  const [editing, setEditing] = useState<(RecurringInput & { id?: string }) | null>(null);

  const simulate = () => run.mutate({ upTo, simulate: true }, { onSuccess: (rows) => setPreview({ upTo, rows }) });
  const generate = () => run.mutate({ upTo, simulate: false }, { onSuccess: (rows) => setPreview({ upTo, rows }) });
  const simulated = preview?.upTo === upTo;

  return (
    <div className="space-y-4" data-testid="gl-recurring">
      <section className="bg-card border border-border rounded-lg" aria-label={tr("gl:recurring.execution")}>
        <div className="p-3 border-b border-border flex flex-wrap items-end gap-2">
          <div className="space-y-1">
            <label htmlFor="gl-recurring-upto" className="block text-xs font-medium">{tr("gl:recurring.ecritures_et_extournes_dues_jusqu_au")}</label>
            <Input id="gl-recurring-upto" type="date" className="h-8 text-xs w-40" value={upTo} onChange={(e) => setUpTo(e.target.value)} />
          </div>
          <Button size="sm" variant="outline" className="h-8 text-xs" disabled={!can || !upTo || run.isPending} onClick={simulate}>
            <Search className="w-3.5 h-3.5 mr-1" /> {tr("gl:recurring.simuler")}
          </Button>
          <Button size="sm" className="h-8 text-xs" disabled={!can || !simulated || run.isPending} onClick={generate}
            title={simulated ? undefined : tr("gl:recurring.simulez_d_abord_a_cette_date")}>
            {run.isPending ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <Play className="w-3.5 h-3.5 mr-1" />} {tr("gl:recurring.generer")}
          </Button>
        </div>
        {preview && (
          <LedgerList<NonNullable<typeof preview>["rows"][number]> id="gl-recurring-preview" rows={preview.rows} rowKey={(r) => `${r.template_id}-${r.run_date}-${r.action}-${preview.rows.indexOf(r)}`} label={tr("gl:recurring.resultat")} empty={tr("gl:recurring.rien_a_generer_ni_a_extourner_a")}
            columns={[
              { key: "code", label: tr("gl:recurring.modele"), kind: "primary", filter: "values", cellClassName: "font-mono", text: (r) => r.code }, day("date", tr("gl:recurring.date"), (r) => r.run_date),
              { key: "action", label: tr("gl:recurring.action"), filter: "values", text: (r) => ACTION[r.action].label, cell: (r) => <StatusBadge status={ACTION[r.action].status} label={ACTION[r.action].label} /> },
              { key: "piece", label: tr("gl:recurring.piece"), cellClassName: "font-mono", text: (r) => r.piece_number, cell: (r) => r.piece_number ?? "—" }, amount("amount", tr("gl:recurring.montant"), (r) => Number(r.amount)),
              { key: "comment", label: tr("gl:recurring.commentaire"), wide: true, text: (r) => r.message },
            ]} />
        )}
      </section>

      <section className="bg-card border border-border rounded-lg" aria-label={tr("gl:recurring.modeles")}>
        <div className="p-3 border-b border-border flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">{tr("gl:recurring.modeles_d_abonnement")}</h3>
          <Button size="sm" className="h-8 text-xs" disabled={!can} onClick={() => setEditing(blank())}><Plus className="w-3.5 h-3.5 mr-1" /> {tr("gl:recurring.nouveau_modele")}</Button>
        </div>
        <LedgerList<RecurringEntry> id="gl-recurring-templates" label={tr("gl:recurring.modeles_d_abonnement")} empty={tr("gl:recurring.aucun_modele_creez_en_un_pour_les")} rows={templates.data ?? []} rowKey={(t) => t.id} columns={[
          { key: "code", label: tr("gl:recurring.code"), kind: "primary", cellClassName: "font-mono", text: (t) => t.code, cell: (t) => t.code },
          { key: "label", label: tr("gl:recurring.libelle"), wide: true, text: (t) => t.description, cell: (t) => t.description },
          { key: "frequency", label: tr("gl:recurring.frequence"), filter: "values", text: (t) => FREQUENCY_LABELS[t.frequency], cell: (t) => FREQUENCY_LABELS[t.frequency] },
          { key: "next", label: tr("gl:recurring.prochaine_echeance"), text: next, sort: (t) => t.next_run_date, cell: next },
          { key: "reverse", label: tr("gl:recurring.extourne"), filter: "values", text: reversed, cell: reversed },
          amount("amount", tr("gl:recurring.montant"), (t) => t.lines.reduce((s, l) => s + Number(l.debit || 0), 0)),
          { key: "state", label: tr("gl:recurring.etat"), filter: "values", text: activeLabel, cell: (t) => <StatusBadge status={t.active ? "success" : "info"} label={activeLabel(t)} /> },
          { key: "action", label: "", kind: "actions", pin: "end", cellClassName: "text-right", cell: (t) => <Button size="sm" variant="ghost" className="h-7 text-xs" disabled={!can} aria-label={tr("gl:recurring.modifier_code", { code: t.code })}
            onClick={() => setEditing(fromEntry(t))}><Pencil className="w-3.5 h-3.5" /></Button> },
        ]} />
      </section>

      <section className="bg-card border border-border rounded-lg" aria-label={tr("gl:recurring.historique")}>
        <h3 className="p-3 border-b border-border text-sm font-semibold">{tr("gl:recurring.ecritures_generees")}</h3>
        <LedgerList<NonNullable<typeof runs.data>[number]> id="gl-recurring-runs" label={tr("gl:recurring.ecritures_generees")} empty={tr("gl:recurring.aucune_ecriture_generee")} rows={runs.data ?? []} rowKey={(r) => r.id} columns={[
          { key: "code", label: tr("gl:recurring.modele"), kind: "primary", filter: "values", cellClassName: "font-mono", text: (r) => r.code, cell: (r) => r.code },
          day("date", tr("gl:recurring.date"), (r) => r.run_date),
          { key: "piece", label: tr("gl:recurring.piece"), cellClassName: "font-mono", text: (r) => r.piece_number, cell: (r) => r.piece_number ?? "—" },
          day("reverse", tr("gl:recurring.extourne_prevue"), (r) => r.reverse_on),
          { key: "reversal", label: tr("gl:recurring.piece_d_extourne"), cellClassName: "font-mono", text: reversalPiece, cell: reversalPiece },
        ]} />
      </section>

      {editing && <RecurringDialog value={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function fromEntry(t: RecurringEntry): RecurringInput & { id: string } {
  const { next_run_date: _n, ...rest } = t;
  return { ...rest, lines: t.lines.map((l) => ({ ...l, debit: Number(l.debit || 0), credit: Number(l.credit || 0) })) };
}

function RecurringDialog({ value, onClose }: { value: RecurringInput & { id?: string }; onClose: () => void }) {
  const [f, setF] = useState(value);
  const accounts = useGlAccountOptions();
  const save = useSaveRecurringEntry();
  const options = (accounts.data ?? []).filter((a) => a.active);
  const issues = lineIssues(f.lines);
  const dates = useMemo(() => upcomingDates(f.frequency, f.day_of_month, f.start_date, f.end_date), [f.frequency, f.day_of_month, f.start_date, f.end_date]);
  const total = (k: "debit" | "credit") => f.lines.reduce((s, l) => s + Number(l[k] || 0), 0);
  const setLine = (i: number, patch: Partial<RecurringLine>) => setF({ ...f, lines: f.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) });
  const ready = issues.length === 0 && f.code.trim() && f.description.trim() && f.start_date;

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <SidePanelContent size="document">
        <DialogHeader><DialogTitle>{value.id ? tr("gl:recurring.modele_code", { code: value.code }) : tr("gl:recurring.nouveau_modele_d_abonnement")}</DialogTitle></DialogHeader>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
          <div className="space-y-1"><label htmlFor="rec-code" className="block font-medium">{tr("gl:recurring.code")}</label>
            <Input id="rec-code" className="h-8 text-xs font-mono" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase() })} /></div>
          <div className="space-y-1 sm:col-span-2"><label htmlFor="rec-description" className="block font-medium">{tr("gl:recurring.libelle")}</label>
            <Input id="rec-description" className="h-8 text-xs" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></div>
          <div className="space-y-1"><label htmlFor="rec-frequency" className="block font-medium">{tr("gl:recurring.frequence")}</label>
            <select id="rec-frequency" className="h-8 w-full rounded-md border border-input bg-background px-2" value={f.frequency}
              onChange={(e) => setF({ ...f, frequency: e.target.value as Frequency })}>
              {(Object.keys(FREQUENCY_LABELS) as Frequency[]).map((k) => <option key={k} value={k}>{FREQUENCY_LABELS[k]}</option>)}
            </select></div>
          <div className="space-y-1"><label htmlFor="rec-day" className="block font-medium">{tr("gl:recurring.jour_du_mois_31_fin_de_mois")}</label>
            <Input id="rec-day" type="number" min={1} max={31} className="h-8 text-xs" value={f.day_of_month}
              onChange={(e) => setF({ ...f, day_of_month: Math.min(31, Math.max(1, Number(e.target.value) || 1)) })} /></div>
          <div className="space-y-1"><label htmlFor="rec-start" className="block font-medium">{tr("gl:recurring.a_partir_du")}</label>
            <Input id="rec-start" type="date" className="h-8 text-xs" value={f.start_date} onChange={(e) => setF({ ...f, start_date: e.target.value })} /></div>
          <div className="space-y-1"><label htmlFor="rec-end" className="block font-medium">{tr("gl:recurring.jusqu_au_facultatif")}</label>
            <Input id="rec-end" type="date" className="h-8 text-xs" value={f.end_date ?? ""} onChange={(e) => setF({ ...f, end_date: e.target.value || null })} /></div>
          <label className="flex items-center gap-2 sm:col-span-2 pt-5"><input id="rec-reverse" type="checkbox" checked={f.auto_reverse}
            onChange={(e) => setF({ ...f, auto_reverse: e.target.checked })} /> {tr("gl:recurring.extourner_automatiquement_le_premier_jour_du_moi")}</label>
          <label className="flex items-center gap-2"><input id="rec-active" type="checkbox" checked={f.active}
            onChange={(e) => setF({ ...f, active: e.target.checked })} /> {tr("gl:recurring.actif")}</label>
        </div>

        <Table mobileColumns={[{ label: tr("gl:recurring.compte"), wide: true }, { label: tr("gl:recurring.libelle"), wide: true }, { label: tr("gl:recurring.debit") }, { label: tr("gl:recurring.credit") }, { label: "", kind: "actions" }]} aria-label={tr("gl:recurring.lignes_du_modele")} className="w-full text-xs">
          <TableHeader><TableRow className="border-b border-border text-muted-foreground">
            {[tr("gl:recurring.compte"), tr("gl:recurring.libelle"), tr("gl:recurring.debit"), tr("gl:recurring.credit"), ""].map((h) => <TableHead key={h} className="px-2 py-1 text-left">{h}</TableHead>)}
          </TableRow></TableHeader>
          <TableBody>
            {f.lines.map((l, i) => (
              <TableRow key={i}>
                <TableCell className="px-1 py-1"><select aria-label={tr("gl:recurring.compte_ligne_v0", { v0: i + 1 })} className="h-8 w-full rounded-md border border-input bg-background px-2"
                  value={l.account_id} onChange={(e) => setLine(i, { account_id: e.target.value })}>
                  <option value="">—</option>
                  {options.map((a) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}
                </select></TableCell>
                <TableCell className="px-1"><Input aria-label={tr("gl:recurring.libelle_ligne_v0", { v0: i + 1 })} className="h-8 text-xs" value={l.description ?? ""} onChange={(e) => setLine(i, { description: e.target.value })} /></TableCell>
                <TableCell className="px-1"><Input aria-label={tr("gl:recurring.debit_ligne_v0", { v0: i + 1 })} inputMode="decimal" className="h-8 w-full text-xs md:w-28" value={l.debit || ""}
                  onChange={(e) => setLine(i, { debit: num(e.target.value), credit: num(e.target.value) > 0 ? 0 : l.credit })} /></TableCell>
                <TableCell className="px-1"><Input aria-label={tr("gl:recurring.credit_ligne_v0", { v0: i + 1 })} inputMode="decimal" className="h-8 w-full text-xs md:w-28" value={l.credit || ""}
                  onChange={(e) => setLine(i, { credit: num(e.target.value), debit: num(e.target.value) > 0 ? 0 : l.debit })} /></TableCell>
                <TableCell><Button size="sm" variant="ghost" className="h-7" aria-label={tr("gl:recurring.supprimer_la_ligne_v0", { v0: i + 1 })} disabled={f.lines.length <= 2}
                  onClick={() => setF({ ...f, lines: f.lines.filter((_, j) => j !== i) })}><Trash2 className="w-3.5 h-3.5" /></Button></TableCell>
              </TableRow>
            ))}
          </TableBody>
          <TableFooter><TableRow className="font-medium"><TableCell colSpan={2} className="px-2 py-1">
            <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setF({ ...f, lines: [...f.lines, { account_id: "", description: "", debit: 0, credit: 0 }] })}>
              <Plus className="w-3.5 h-3.5 mr-1" /> {tr("gl:recurring.ligne")}</Button></TableCell>
            <TableCell className="tabular-nums px-2" data-testid="rec-total-debit">{fmt(total("debit"))}</TableCell>
            <TableCell className="tabular-nums px-2" data-testid="rec-total-credit">{fmt(total("credit"))}</TableCell><TableCell /></TableRow></TableFooter>
        </Table>

        <div className="text-[11px] space-y-1" data-testid="rec-preview">
          {issues.map((m) => <p key={m} className="text-destructive">{m}</p>)}
          {dates.length > 0 && <p className="text-muted-foreground">{tr("gl:recurring.prochaines_ecritures")} {dates.map((d) =>
            f.auto_reverse ? `${dateFr(d)} (extourne ${dateFr(reversalDate(d))})` : dateFr(d)).join(" ; ")}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={onClose}>{tr("gl:recurring.annuler")}</Button>
          <Button size="sm" disabled={!ready || save.isPending} onClick={() => save.mutate(f, { onSuccess: onClose })}>{tr("gl:recurring.enregistrer")}</Button>
        </DialogFooter>
      </SidePanelContent>
    </Dialog>
  );
}
