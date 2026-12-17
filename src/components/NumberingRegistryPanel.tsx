import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useMyAccess } from "@/hooks/use-my-access";
import { useNumberingRegistry, useSaveNumberingSeries } from "@/hooks/use-numbering";
import { groupByModule, previewNumber, RESET_LABELS, seriesIssue, type NumberingSeries, type ResetFrequency } from "@/lib/numbering";

/*
 * Paramètres → Numérotation des pièces (V340, CODIF-1) : une série par type de pièce, pour tous les modules, au même
 * endroit (comme les plages de numéros SAP par type de pièce). Les numéros déjà émis ne changent jamais ; une
 * modification vaut pour les prochaines pièces.
 */
type Draft = { prefix: string; format: string; reset_frequency: ResetFrequency };

function SeriesRow({ row, canEdit }: { row: NumberingSeries; canEdit: boolean }) {
  const save = useSaveNumberingSeries();
  const [draft, setDraft] = useState<Draft>({ prefix: row.prefix, format: row.format, reset_frequency: row.reset_frequency });
  const changed = draft.prefix !== row.prefix || draft.format !== row.format || draft.reset_frequency !== row.reset_frequency;
  const issue = seriesIssue(draft.format, draft.reset_frequency);
  const id = `numbering-${row.doc_type}`;
  return (
    <tr className="border-t border-border/60 align-top" data-testid="numbering-row">
      <td className="px-3 py-2">
        <div className="font-medium">{row.label}</div>
        <div className="text-xs text-muted-foreground">{row.configured ? "Série de la société" : "Format par défaut (créé à la première pièce)"}</div>
      </td>
      <td className="px-3 py-2">
        <Input id={`${id}-prefix`} aria-label={`Préfixe — ${row.label}`} value={draft.prefix} maxLength={12} disabled={!canEdit || save.isPending}
          onChange={(e) => setDraft({ ...draft, prefix: e.target.value })} className="w-24 font-mono" />
      </td>
      <td className="px-3 py-2">
        <Input id={`${id}-format`} aria-label={`Format — ${row.label}`} value={draft.format} maxLength={40} disabled={!canEdit || save.isPending}
          onChange={(e) => setDraft({ ...draft, format: e.target.value })} className="w-44 font-mono" aria-invalid={Boolean(issue)} />
        {issue && <p role="alert" className="mt-1 max-w-xs text-xs text-destructive">{issue}</p>}
      </td>
      <td className="px-3 py-2">
        <Select value={draft.reset_frequency} disabled={!canEdit || save.isPending}
          onValueChange={(v) => setDraft({ ...draft, reset_frequency: v as ResetFrequency })}>
          <SelectTrigger aria-label={`Remise à zéro — ${row.label}`} className="w-48"><SelectValue /></SelectTrigger>
          <SelectContent>
            {(Object.keys(RESET_LABELS) as ResetFrequency[]).map((k) => <SelectItem key={k} value={k}>{RESET_LABELS[k]}</SelectItem>)}
          </SelectContent>
        </Select>
      </td>
      <td className="px-3 py-2 font-mono text-sm" data-testid="numbering-preview">
        {previewNumber(draft.prefix, draft.format, changed && draft.reset_frequency !== row.reset_frequency ? 1 : row.next_number)}
      </td>
      <td className="px-3 py-2 text-right">
        {canEdit && (
          <Button size="sm" disabled={!changed || Boolean(issue) || save.isPending}
            onClick={() => save.mutate({ doc_type: row.doc_type, ...draft })}>Enregistrer</Button>
        )}
      </td>
    </tr>
  );
}

export function NumberingRegistryPanel() {
  const registry = useNumberingRegistry();
  const access = useMyAccess();
  const perms = access.data?.permissions ?? [];
  const canEdit = perms.includes("numbering.settings") || perms.includes("ar.settings");
  if (registry.isPending) return <p className="text-sm text-muted-foreground">Chargement de la numérotation…</p>;
  if (registry.isError) return <p role="alert" className="text-sm text-destructive">Numérotation indisponible : {registry.error.message}</p>;
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Chaque type de pièce a sa série, attribuée par la base, sans trou. Jetons du format : <span className="font-mono">PREFIX</span>,{" "}
        <span className="font-mono">YYYY</span> ou <span className="font-mono">YY</span> (année), <span className="font-mono">MM</span> (mois),{" "}
        <span className="font-mono">#</span> (chiffres du numéro). Une modification vaut pour les prochaines pièces ; les numéros déjà émis ne changent pas.
      </p>
      {!canEdit && <p className="text-sm text-muted-foreground">Consultation seule : le droit « Paramétrer la numérotation des pièces » est requis pour modifier.</p>}
      {groupByModule(registry.data ?? []).map((g) => (
        <Card key={g.module}>
          <CardHeader className="pb-2"><CardTitle className="text-sm">{g.label}</CardTitle></CardHeader>
          <CardContent className="overflow-x-auto p-0">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted-foreground">
                <tr><th className="px-3 py-2">Pièce</th><th className="px-3 py-2">Préfixe</th><th className="px-3 py-2">Format</th>
                  <th className="px-3 py-2">Remise à zéro</th><th className="px-3 py-2">Prochain numéro</th><th className="px-3 py-2" /></tr>
              </thead>
              <tbody>{g.rows.map((r) => <SeriesRow key={`${r.doc_type}-${r.format}-${r.reset_frequency}-${r.prefix}`} row={r} canEdit={canEdit} />)}</tbody>
            </table>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
