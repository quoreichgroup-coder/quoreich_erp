import { useState } from "react";
import { Loader2, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table } from "@/components/ui/table";
import { StatusBadge } from "@/components/StatusBadge";
import { useMyAccess } from "@/hooks/use-my-access";
import {
  JOURNAL_KINDS, useCompanyJournals, useJournalSources, useSaveTenantJournal, useSetJournalRule, type JournalKind,
} from "@/hooks/use-company-journals";
import { sourceLabel } from "@/lib/gl-labels";

/**
 * Journaux et numérotation (V366) : journaux de référence et journaux de la société, numérotation continue par
 * journal et par année, et orientation de chaque origine d'écriture vers un journal. Sans règle, l'origine garde
 * son journal de référence.
 */
export function GlJournalSettings() {
  const { data: access } = useMyAccess();
  const can = (access?.permissions ?? []).includes("accounting.chart_admin");
  const q = useCompanyJournals();
  const sources = useJournalSources();
  const save = useSaveTenantJournal();
  const setRule = useSetJournalRule();
  const [draft, setDraft] = useState<{ code: string; label: string; kind: JournalKind } | null>(null);

  if (q.isPending) return <div className="p-6"><Loader2 className="w-4 h-4 animate-spin" /></div>;
  if (q.isError) return <p className="text-xs text-destructive" role="alert">{(q.error as Error).message}</p>;
  const year = new Date().getFullYear();
  const piece = (code: string, n: number) => `${code}-${year}-${String(n).padStart(6, "0")}`;
  const usable = q.data.journals.filter((j) => j.active);
  const codeOk = draft && /^[A-Z][A-Z0-9]{1,5}$/.test(draft.code) && !q.data.journals.some((j) => j.code === draft.code);

  return (
    <div className="space-y-4 max-w-4xl">
      <section className="bg-card border border-border rounded-lg" data-testid="gl-journals">
        <div className="p-3 border-b border-border flex flex-wrap items-start justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold">Journaux et numérotation des pièces</h3>
            <p className="text-xs text-muted-foreground">Journaux SYSCOHADA de référence et journaux de la société. Chaque journal a sa numérotation continue par année (JOURNAL-AAAA-NNNNNN), attribuée par la base.</p>
          </div>
          <Button size="sm" className="h-8 text-xs" disabled={!can || Boolean(draft)} onClick={() => setDraft({ code: "", label: "", kind: "misc" })}>
            <Plus className="w-3.5 h-3.5 mr-1" /> Nouveau journal
          </Button>
        </div>
        {draft && (
          <div className="p-3 border-b border-border grid grid-cols-1 sm:grid-cols-4 gap-2 text-xs items-end" data-testid="gl-journal-form">
            <div className="space-y-1"><label htmlFor="journal-code" className="block font-medium">Code (2 à 6 caractères)</label>
              <Input id="journal-code" className="h-8 text-xs font-mono" value={draft.code} onChange={(e) => setDraft({ ...draft, code: e.target.value.toUpperCase() })} /></div>
            <div className="space-y-1"><label htmlFor="journal-label" className="block font-medium">Libellé</label>
              <Input id="journal-label" className="h-8 text-xs" value={draft.label} onChange={(e) => setDraft({ ...draft, label: e.target.value })} /></div>
            <div className="space-y-1"><label htmlFor="journal-kind" className="block font-medium">Nature</label>
              <select id="journal-kind" className="h-8 w-full rounded-md border border-input bg-background px-2" value={draft.kind}
                onChange={(e) => setDraft({ ...draft, kind: e.target.value as JournalKind })}>
                {(Object.keys(JOURNAL_KINDS) as JournalKind[]).map((k) => <option key={k} value={k}>{JOURNAL_KINDS[k]}</option>)}
              </select></div>
            <div className="flex gap-2">
              <Button size="sm" className="h-8 text-xs" disabled={!codeOk || !draft.label.trim() || save.isPending}
                onClick={() => save.mutate(draft, { onSuccess: () => setDraft(null) })}>Créer</Button>
              <Button size="sm" variant="outline" className="h-8 text-xs" onClick={() => setDraft(null)}>Annuler</Button>
            </div>
            {draft.code && !codeOk && <p className="sm:col-span-4 text-destructive">Code déjà utilisé ou invalide : lettres majuscules et chiffres, commençant par une lettre.</p>}
          </div>
        )}
        <Table aria-label="Journaux et numérotation des pièces" className="w-full text-xs">
          <thead><tr className="bg-muted/30 text-muted-foreground">
            {["Code", "Journal", "Origine", `Dernière pièce ${year}`, "Prochaine pièce", "État", ""].map((h) => <th key={h} className="px-3 py-2 text-left">{h}</th>)}
          </tr></thead>
          <tbody>
            {q.data.journals.map((j) => {
              const c = q.data.counters.find((x) => x.journal_code === j.code && x.year === year);
              const own = q.data.own.find((o) => o.code === j.code);
              return (
                <tr key={j.code} className="border-t border-border/50">
                  <td className="px-3 py-2 font-mono">{j.code}</td><td>{j.label}</td>
                  <td>{j.is_reference ? "Référence" : `Société · ${JOURNAL_KINDS[j.kind as JournalKind] ?? ""}`}</td>
                  <td className="tabular-nums font-mono">{c ? piece(j.code, c.last_value) : "—"}</td>
                  <td className="font-mono">{piece(j.code, (c?.last_value ?? 0) + 1)}</td>
                  <td><StatusBadge status={j.active ? "success" : "info"} label={j.active ? "Actif" : "Inactif"} /></td>
                  <td className="text-right pr-3">{own && (
                    <Button size="sm" variant="ghost" className="h-7 text-xs" disabled={!can || save.isPending}
                      onClick={() => save.mutate({ id: own.id, active: !own.active })}>{own.active ? "Désactiver" : "Réactiver"}</Button>
                  )}</td>
                </tr>
              );
            })}
          </tbody>
        </Table>
      </section>

      <section className="bg-card border border-border rounded-lg" data-testid="gl-journal-sources">
        <div className="p-3 border-b border-border">
          <h3 className="text-sm font-semibold">Journal de chaque origine</h3>
          <p className="text-xs text-muted-foreground">Une écriture prend le journal choisi ici pour son origine. « Journal de référence » rétablit le journal standard. Le changement vaut pour les écritures suivantes ; les écritures passées gardent leur journal et leur numéro.</p>
        </div>
        <Table aria-label="Journal de chaque origine" className="w-full text-xs">
          <thead><tr className="bg-muted/30 text-muted-foreground">
            {["Module", "Origine", "Journal de référence", "Journal utilisé"].map((h) => <th key={h} className="px-3 py-2 text-left">{h}</th>)}
          </tr></thead>
          <tbody>
            {(sources.data ?? []).map((s) => (
              <tr key={s.source} className="border-t border-border/50">
                <td className="px-3 py-2">{s.module_label}</td><td>{sourceLabel(s.source)}</td><td className="font-mono">{s.default_journal}</td>
                <td className="py-1">
                  <select aria-label={`Journal pour ${sourceLabel(s.source)}`} className="h-8 rounded-md border border-input bg-background px-2"
                    disabled={!can || setRule.isPending} value={s.rule_journal ?? ""}
                    onChange={(e) => setRule.mutate({ source: s.source, journal: e.target.value })}>
                    <option value="">Journal de référence ({s.default_journal})</option>
                    {usable.map((j) => <option key={j.code} value={j.code}>{j.code} · {j.label}</option>)}
                  </select>
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
      </section>
    </div>
  );
}
