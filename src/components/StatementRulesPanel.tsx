import { useTranslation } from "react-i18next";
import { useRef, useState } from "react";
import { Loader2, Plus } from "lucide-react";
import { Table } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useGLAccounts } from "@/hooks/use-gl-data";
import { useTreasuryAccounts } from "@/hooks/use-treasury-accounts";
import { useDeleteStatementRule, useEnsureStatementRules, useSaveStatementRule, useStatementRules, type StatementRule } from "@/hooks/use-statement-rules";
import { appConfirm } from "@/lib/app-dialogs";

const DIRECTION: Record<StatementRule["direction"], string> = { out: "Sortie", in: "Entrée", any: "Entrée ou sortie" };

/**
 * Règles d'affectation des lignes de relevé (V176) : préconfigurées depuis le référentiel de la société (frais, agios,
 * intérêts), modifiables et désactivables. Une ligne de relevé dont le libellé contient un mot-clé est comptabilisée
 * sur le compte de la règle, sans saisie.
 */
export function StatementRulesPanel({ canEdit }: { canEdit: boolean }) {
  useTranslation("treasury");
  useEnsureStatementRules(true);
  const { data: rules = [], isPending, error, refetch } = useStatementRules();
  const save = useSaveStatementRule();
  const remove = useDeleteStatementRule();
  const [editing, setEditing] = useState<StatementRule | "new" | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);

  return (
    <section aria-labelledby="statement-rules-title" className="bg-card border border-border rounded-lg p-5 space-y-3 max-w-4xl">
      <div className="flex flex-wrap items-start gap-2">
        <div className="mr-auto">
          <h3 id="statement-rules-title" className="text-sm font-semibold text-foreground">Règles d'affectation des lignes de relevé</h3>
          <p className="text-xs text-muted-foreground">Les frais, agios et intérêts que seule la banque connaît sont reconnus à leur libellé et comptabilisés sur le compte de la règle. Règles préconfigurées depuis votre référentiel comptable : à faire valider par votre expert-comptable.</p>
        </div>
        {canEdit && <Button ref={trigger} size="sm" className="text-xs gap-1.5" onClick={(e) => { trigger.current = e.currentTarget; setEditing("new"); }}>
          <Plus className="w-3.5 h-3.5" /> Nouvelle règle</Button>}
      </div>
      {error && <p role="alert" className="text-xs text-destructive">Impossible de charger les règles. <Button variant="link" className="h-auto p-0 text-xs" onClick={() => void refetch()}>Réessayer</Button></p>}
      {isPending ? <div className="flex justify-center py-4"><Loader2 className="w-4 h-4 animate-spin text-muted-foreground" /></div> : (
        <div className="overflow-x-auto">
          <Table aria-label="Règles d'affectation des lignes de relevé" className="w-full text-xs">
            <thead><tr className="bg-muted/30 text-muted-foreground text-left">
              <th className="p-2">Mots-clés du libellé</th><th>Sens</th><th>Compte</th><th>Libellé d'écriture</th><th className="text-right">Priorité</th><th>Active</th><th />
            </tr></thead>
            <tbody>
              {rules.length === 0 && <tr><td colSpan={7} className="p-4 text-center text-muted-foreground">Aucune règle : les lignes inconnues de l'ERP se comptabilisent une à une depuis le relevé.</td></tr>}
              {rules.map((r) => (
                <tr key={r.id} className="border-b border-border/50" data-testid="statement-rule-row">
                  <td className="p-2 font-mono">{r.keywords.split("|").join(" · ")}</td><td>{DIRECTION[r.direction]}</td>
                  <td>{r.gl_account ? `${r.gl_account.code} — ${r.gl_account.name}` : "—"}</td><td>{r.label ?? "libellé de la banque"}</td>
                  <td className="text-right tabular-nums">{r.priority}</td>
                  <td><Switch aria-label={`Règle active : ${r.label ?? r.keywords}`} checked={r.is_active} disabled={!canEdit || save.isPending}
                    onCheckedChange={(v) => save.mutate({ ...r, is_active: v })} /></td>
                  <td className="text-right whitespace-nowrap">{canEdit && <>
                    <Button size="sm" variant="outline" className="text-xs" onClick={(e) => { trigger.current = e.currentTarget; setEditing(r); }}>Modifier</Button>{" "}
                    <Button size="sm" variant="ghost" className="text-xs text-destructive" disabled={remove.isPending}
                      onClick={async () => { if (await appConfirm(`Supprimer la règle « ${r.label ?? r.keywords} » ?`)) remove.mutate(r.id); }}>Supprimer</Button></>}</td>
                </tr>))}
            </tbody>
          </Table>
        </div>)}
      {editing && <RuleDialog rule={editing === "new" ? null : editing} returnFocusRef={trigger} onClose={() => setEditing(null)} />}
    </section>
  );
}

function RuleDialog({ rule, onClose, returnFocusRef }: { rule: StatementRule | null; onClose: () => void; returnFocusRef: React.RefObject<HTMLButtonElement | null> }) {
  const { data: gl = [] } = useGLAccounts();
  const { data: treasury = [] } = useTreasuryAccounts();
  const save = useSaveStatementRule();
  const treasuryGl = new Set(treasury.map((a) => a.gl_account_id));
  // Contrepartie : compte de détail actif, ouvert à la saisie, hors comptes de trésorerie.
  const counters = (gl as any[]).filter((g) => g.is_active && !g.is_header && (g.posting_mode ?? "manual") === "manual" && !treasuryGl.has(g.id));
  const [f, setF] = useState({ keywords: rule?.keywords ?? "", direction: rule?.direction ?? "out", gl: rule?.gl_account_id ?? "", label: rule?.label ?? "", priority: String(rule?.priority ?? 100) });
  const priority = Number(f.priority);
  const ok = f.keywords.trim() !== "" && f.gl !== "" && Number.isInteger(priority) && priority >= 0 && priority <= 1000;
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-lg" returnFocusRef={returnFocusRef}>
        <DialogHeader><DialogTitle className="text-sm">{rule ? "Modifier la règle d'affectation" : "Nouvelle règle d'affectation"}</DialogTitle>
          <DialogDescription className="text-xs">Mots-clés séparés par « | », cherchés sans casse ni accents dans le libellé et la référence de la ligne. La règle de plus petite priorité l'emporte.</DialogDescription></DialogHeader>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1 sm:col-span-2"><Label htmlFor="rule-keywords" className="text-xs">Mots-clés</Label>
            <Input id="rule-keywords" className="text-xs font-mono" placeholder="FRAIS|COMMISSION|TENUE DE COMPTE" value={f.keywords} onChange={(e) => setF({ ...f, keywords: e.target.value })} /></div>
          <div className="space-y-1"><Label htmlFor="rule-direction" className="text-xs">Sens</Label>
            <select id="rule-direction" className="w-full h-9 rounded-md border border-input bg-background px-2 text-xs" value={f.direction} onChange={(e) => setF({ ...f, direction: e.target.value as StatementRule["direction"] })}>
              <option value="out">Sortie (débit du compte bancaire)</option><option value="in">Entrée (crédit du compte bancaire)</option><option value="any">Entrée ou sortie</option>
            </select></div>
          <div className="space-y-1"><Label htmlFor="rule-priority" className="text-xs">Priorité (0 à 1 000)</Label>
            <Input id="rule-priority" inputMode="numeric" className="text-xs text-right" value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })} /></div>
          <div className="space-y-1 sm:col-span-2"><Label htmlFor="rule-gl" className="text-xs">Compte de contrepartie</Label>
            <select id="rule-gl" className="w-full min-w-0 h-9 rounded-md border border-input bg-background px-2 text-xs" value={f.gl} onChange={(e) => setF({ ...f, gl: e.target.value })}>
              <option value="">— choisir —</option>{counters.map((g) => <option key={g.id} value={g.id}>{g.code} — {g.name}</option>)}
            </select></div>
          <div className="space-y-1 sm:col-span-2"><Label htmlFor="rule-label" className="text-xs">Libellé d'écriture (vide = libellé de la banque)</Label>
            <Input id="rule-label" className="text-xs" value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} /></div>
        </div>
        <DialogFooter><Button size="sm" variant="outline" onClick={onClose}>Annuler</Button>
          <Button size="sm" disabled={!ok || save.isPending} onClick={() => save.mutate({ id: rule?.id, keywords: f.keywords, direction: f.direction, gl_account_id: f.gl, label: f.label, priority, is_active: rule?.is_active ?? true }, { onSuccess: onClose })}>
            {save.isPending ? <Loader2 className="w-3 h-3 animate-spin" /> : "Enregistrer"}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
