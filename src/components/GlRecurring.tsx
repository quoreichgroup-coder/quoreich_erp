import { useMemo, useState } from "react";
import { Loader2, Pencil, Play, Plus, Search, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table } from "@/components/ui/table";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { StatusBadge } from "@/components/StatusBadge";
import { useMyAccess } from "@/hooks/use-my-access";
import { useGlAccountOptions } from "@/hooks/use-accounting-setup";
import {
  useRecurringEntries, useRecurringRuns, useRunRecurring, useSaveRecurringEntry,
  type RecurringEntry, type RecurringInput, type RecurringResult,
} from "@/hooks/use-gl-recurring";
import { FREQUENCY_LABELS, lineIssues, reversalDate, upcomingDates, type Frequency, type RecurringLine } from "@/lib/gl-recurring";

const fmt = (n: number) => n.toLocaleString("fr-FR", { maximumFractionDigits: 2 });
const dateFr = (iso: string | null) => (iso ? iso.split("-").reverse().join("/") : "—");
const today = () => new Date().toISOString().slice(0, 10);
const num = (s: string) => Number(String(s).replace(/\s/g, "").replace(",", ".")) || 0;
const ACTION: Record<RecurringResult["action"], { status: string; label: string }> = {
  generate: { status: "info", label: "Écriture" },
  reverse: { status: "success", label: "Extourne" },
  waiting: { status: "warning", label: "En attente" },
};

const blank = (): RecurringInput => ({
  code: "", description: "", frequency: "monthly", day_of_month: 31, start_date: today(), end_date: null,
  auto_reverse: false, active: true,
  lines: [{ account_id: "", description: "", debit: 0, credit: 0 }, { account_id: "", description: "", debit: 0, credit: 0 }],
});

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
      <section className="bg-card border border-border rounded-lg" aria-label="Exécution">
        <div className="p-3 border-b border-border flex flex-wrap items-end gap-2">
          <div className="space-y-1">
            <label htmlFor="gl-recurring-upto" className="block text-xs font-medium">Écritures et extournes dues jusqu'au</label>
            <Input id="gl-recurring-upto" type="date" className="h-8 text-xs w-40" value={upTo} onChange={(e) => setUpTo(e.target.value)} />
          </div>
          <Button size="sm" variant="outline" className="h-8 text-xs" disabled={!can || !upTo || run.isPending} onClick={simulate}>
            <Search className="w-3.5 h-3.5 mr-1" /> Simuler
          </Button>
          <Button size="sm" className="h-8 text-xs" disabled={!can || !simulated || run.isPending} onClick={generate}
            title={simulated ? undefined : "Simulez d'abord à cette date"}>
            {run.isPending ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <Play className="w-3.5 h-3.5 mr-1" />} Générer
          </Button>
        </div>
        {preview && (
          <Table aria-label="Résultat" className="w-full text-xs">
            <thead><tr className="border-b border-border bg-muted/30 text-muted-foreground">
              {["Modèle", "Date", "Action", "Pièce", "Montant", "Commentaire"].map((h) => <th key={h} className="px-3 py-2 text-left">{h}</th>)}
            </tr></thead>
            <tbody>
              {preview.rows.length === 0 && <tr><td colSpan={6} className="p-4 text-center text-muted-foreground">Rien à générer ni à extourner à cette date.</td></tr>}
              {preview.rows.map((r, i) => (
                <tr key={`${r.template_id}-${r.run_date}-${r.action}-${i}`} className="border-b border-border/50">
                  <td className="px-3 py-2 font-mono">{r.code}</td><td>{dateFr(r.run_date)}</td>
                  <td><StatusBadge status={ACTION[r.action].status} label={ACTION[r.action].label} /></td>
                  <td className="font-mono">{r.piece_number ?? "—"}</td><td className="tabular-nums">{fmt(Number(r.amount))}</td><td>{r.message}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </section>

      <section className="bg-card border border-border rounded-lg" aria-label="Modèles">
        <div className="p-3 border-b border-border flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">Modèles d'abonnement</h3>
          <Button size="sm" className="h-8 text-xs" disabled={!can} onClick={() => setEditing(blank())}><Plus className="w-3.5 h-3.5 mr-1" /> Nouveau modèle</Button>
        </div>
        <Table aria-label="Modèles d'abonnement" className="w-full text-xs">
          <thead><tr className="border-b border-border bg-muted/30 text-muted-foreground">
            {["Code", "Libellé", "Fréquence", "Prochaine échéance", "Extourne", "Montant", "État", ""].map((h) => <th key={h} className="px-3 py-2 text-left">{h}</th>)}
          </tr></thead>
          <tbody>
            {(templates.data ?? []).length === 0 && <tr><td colSpan={8} className="p-4 text-center text-muted-foreground">Aucun modèle. Créez-en un pour les loyers, abonnements, provisions ou factures non parvenues.</td></tr>}
            {(templates.data ?? []).map((t) => (
              <tr key={t.id} className="border-b border-border/50">
                <td className="px-3 py-2 font-mono">{t.code}</td><td>{t.description}</td><td>{FREQUENCY_LABELS[t.frequency]}</td>
                <td>{t.next_run_date ? dateFr(t.next_run_date) : "Terminé"}</td><td>{t.auto_reverse ? "Oui" : "Non"}</td>
                <td className="tabular-nums">{fmt(t.lines.reduce((s, l) => s + Number(l.debit || 0), 0))}</td>
                <td><StatusBadge status={t.active ? "success" : "info"} label={t.active ? "Actif" : "Suspendu"} /></td>
                <td className="text-right pr-3">
                  <Button size="sm" variant="ghost" className="h-7 text-xs" disabled={!can} aria-label={`Modifier ${t.code}`}
                    onClick={() => setEditing(fromEntry(t))}><Pencil className="w-3.5 h-3.5" /></Button>
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
      </section>

      <section className="bg-card border border-border rounded-lg" aria-label="Historique">
        <h3 className="p-3 border-b border-border text-sm font-semibold">Écritures générées</h3>
        <Table aria-label="Écritures générées" className="w-full text-xs">
          <thead><tr className="border-b border-border bg-muted/30 text-muted-foreground">
            {["Modèle", "Date", "Pièce", "Extourne prévue", "Pièce d'extourne"].map((h) => <th key={h} className="px-3 py-2 text-left">{h}</th>)}
          </tr></thead>
          <tbody>
            {(runs.data ?? []).length === 0 && <tr><td colSpan={5} className="p-4 text-center text-muted-foreground">Aucune écriture générée.</td></tr>}
            {(runs.data ?? []).map((r) => (
              <tr key={r.id} className="border-b border-border/50">
                <td className="px-3 py-2 font-mono">{r.code}</td><td>{dateFr(r.run_date)}</td><td className="font-mono">{r.piece_number ?? "—"}</td>
                <td>{dateFr(r.reverse_on)}</td><td className="font-mono">{r.reversal_piece_number ?? (r.reverse_on ? "À venir" : "—")}</td>
              </tr>
            ))}
          </tbody>
        </Table>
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
      <DialogContent className="max-w-3xl">
        <DialogHeader><DialogTitle>{value.id ? `Modèle ${value.code}` : "Nouveau modèle d'abonnement"}</DialogTitle></DialogHeader>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
          <div className="space-y-1"><label htmlFor="rec-code" className="block font-medium">Code</label>
            <Input id="rec-code" className="h-8 text-xs font-mono" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase() })} /></div>
          <div className="space-y-1 sm:col-span-2"><label htmlFor="rec-description" className="block font-medium">Libellé</label>
            <Input id="rec-description" className="h-8 text-xs" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></div>
          <div className="space-y-1"><label htmlFor="rec-frequency" className="block font-medium">Fréquence</label>
            <select id="rec-frequency" className="h-8 w-full rounded-md border border-input bg-background px-2" value={f.frequency}
              onChange={(e) => setF({ ...f, frequency: e.target.value as Frequency })}>
              {(Object.keys(FREQUENCY_LABELS) as Frequency[]).map((k) => <option key={k} value={k}>{FREQUENCY_LABELS[k]}</option>)}
            </select></div>
          <div className="space-y-1"><label htmlFor="rec-day" className="block font-medium">Jour du mois (31 = fin de mois)</label>
            <Input id="rec-day" type="number" min={1} max={31} className="h-8 text-xs" value={f.day_of_month}
              onChange={(e) => setF({ ...f, day_of_month: Math.min(31, Math.max(1, Number(e.target.value) || 1)) })} /></div>
          <div className="space-y-1"><label htmlFor="rec-start" className="block font-medium">À partir du</label>
            <Input id="rec-start" type="date" className="h-8 text-xs" value={f.start_date} onChange={(e) => setF({ ...f, start_date: e.target.value })} /></div>
          <div className="space-y-1"><label htmlFor="rec-end" className="block font-medium">Jusqu'au (facultatif)</label>
            <Input id="rec-end" type="date" className="h-8 text-xs" value={f.end_date ?? ""} onChange={(e) => setF({ ...f, end_date: e.target.value || null })} /></div>
          <label className="flex items-center gap-2 sm:col-span-2 pt-5"><input id="rec-reverse" type="checkbox" checked={f.auto_reverse}
            onChange={(e) => setF({ ...f, auto_reverse: e.target.checked })} /> Extourner automatiquement le premier jour du mois suivant</label>
          <label className="flex items-center gap-2"><input id="rec-active" type="checkbox" checked={f.active}
            onChange={(e) => setF({ ...f, active: e.target.checked })} /> Actif</label>
        </div>

        <Table aria-label="Lignes du modèle" className="w-full text-xs">
          <thead><tr className="border-b border-border text-muted-foreground">
            {["Compte", "Libellé", "Débit", "Crédit", ""].map((h) => <th key={h} className="px-2 py-1 text-left">{h}</th>)}
          </tr></thead>
          <tbody>
            {f.lines.map((l, i) => (
              <tr key={i}>
                <td className="px-1 py-1"><select aria-label={`Compte ligne ${i + 1}`} className="h-8 w-full rounded-md border border-input bg-background px-2"
                  value={l.account_id} onChange={(e) => setLine(i, { account_id: e.target.value })}>
                  <option value="">—</option>
                  {options.map((a) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}
                </select></td>
                <td className="px-1"><Input aria-label={`Libellé ligne ${i + 1}`} className="h-8 text-xs" value={l.description ?? ""} onChange={(e) => setLine(i, { description: e.target.value })} /></td>
                <td className="px-1"><Input aria-label={`Débit ligne ${i + 1}`} inputMode="decimal" className="h-8 text-xs w-28" value={l.debit || ""}
                  onChange={(e) => setLine(i, { debit: num(e.target.value), credit: num(e.target.value) > 0 ? 0 : l.credit })} /></td>
                <td className="px-1"><Input aria-label={`Crédit ligne ${i + 1}`} inputMode="decimal" className="h-8 text-xs w-28" value={l.credit || ""}
                  onChange={(e) => setLine(i, { credit: num(e.target.value), debit: num(e.target.value) > 0 ? 0 : l.debit })} /></td>
                <td><Button size="sm" variant="ghost" className="h-7" aria-label={`Supprimer la ligne ${i + 1}`} disabled={f.lines.length <= 2}
                  onClick={() => setF({ ...f, lines: f.lines.filter((_, j) => j !== i) })}><Trash2 className="w-3.5 h-3.5" /></Button></td>
              </tr>
            ))}
          </tbody>
          <tfoot><tr className="font-medium"><td colSpan={2} className="px-2 py-1">
            <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setF({ ...f, lines: [...f.lines, { account_id: "", description: "", debit: 0, credit: 0 }] })}>
              <Plus className="w-3.5 h-3.5 mr-1" /> Ligne</Button></td>
            <td className="tabular-nums px-2" data-testid="rec-total-debit">{fmt(total("debit"))}</td>
            <td className="tabular-nums px-2" data-testid="rec-total-credit">{fmt(total("credit"))}</td><td /></tr></tfoot>
        </Table>

        <div className="text-[11px] space-y-1" data-testid="rec-preview">
          {issues.map((m) => <p key={m} className="text-destructive">{m}</p>)}
          {dates.length > 0 && <p className="text-muted-foreground">Prochaines écritures : {dates.map((d) =>
            f.auto_reverse ? `${dateFr(d)} (extourne ${dateFr(reversalDate(d))})` : dateFr(d)).join(" ; ")}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={onClose}>Annuler</Button>
          <Button size="sm" disabled={!ready || save.isPending} onClick={() => save.mutate(f, { onSuccess: onClose })}>Enregistrer</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
