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
import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";

const DIRECTION = lazyValue<Record<StatementRule["direction"], string>>(() => ({ out: tr("treasury:rules.out"), in: tr("treasury:rules.in"), any: tr("treasury:rules.any") }));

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
          <h3 id="statement-rules-title" className="text-sm font-semibold text-foreground">{tr("treasury:rules.title")}</h3>
          <p className="text-xs text-muted-foreground">{tr("treasury:rules.help")}</p>
        </div>
        {canEdit && <Button ref={trigger} size="sm" className="text-xs gap-1.5" onClick={(e) => { trigger.current = e.currentTarget; setEditing("new"); }}>
          <Plus className="w-3.5 h-3.5" /> {tr("treasury:rules.new")}</Button>}
      </div>
      {error && <p role="alert" className="text-xs text-destructive">{tr("treasury:rules.load_error")} <Button variant="link" className="h-auto p-0 text-xs" onClick={() => void refetch()}>{tr("treasury:common.retry")}</Button></p>}
      {isPending ? <div className="flex justify-center py-4"><Loader2 className="w-4 h-4 animate-spin text-muted-foreground" /></div> : (
        <div className="overflow-x-auto">
          <Table aria-label={tr("treasury:rules.title")} className="w-full text-xs">
            <thead><tr className="bg-muted/30 text-muted-foreground text-left">
              <th className="p-2">{tr("treasury:rules.keywords_label")}</th><th>{tr("treasury:common.direction")}</th><th>{tr("treasury:common.account")}</th><th>{tr("treasury:rules.entry_label")}</th><th className="text-right">{tr("treasury:rules.priority")}</th><th>{tr("treasury:rules.active")}</th><th />
            </tr></thead>
            <tbody>
              {rules.length === 0 && <tr><td colSpan={7} className="p-4 text-center text-muted-foreground">{tr("treasury:rules.none")}</td></tr>}
              {rules.map((r) => (
                <tr key={r.id} className="border-b border-border/50" data-testid="statement-rule-row">
                  <td className="p-2 font-mono">{r.keywords.split("|").join(" · ")}</td><td>{DIRECTION[r.direction]}</td>
                  <td>{r.gl_account ? `${r.gl_account.code} — ${r.gl_account.name}` : "—"}</td><td>{r.label ?? tr("treasury:rules.bank_label")}</td>
                  <td className="text-right tabular-nums">{r.priority}</td>
                  <td><Switch aria-label={tr("treasury:rules.active_named", { name: r.label ?? r.keywords })} checked={r.is_active} disabled={!canEdit || save.isPending}
                    onCheckedChange={(v) => save.mutate({ ...r, is_active: v })} /></td>
                  <td className="text-right whitespace-nowrap">{canEdit && <>
                    <Button size="sm" variant="outline" className="text-xs" onClick={(e) => { trigger.current = e.currentTarget; setEditing(r); }}>{tr("treasury:common.edit")}</Button>{" "}
                    <Button size="sm" variant="ghost" className="text-xs text-destructive" disabled={remove.isPending}
                      onClick={async () => { if (await appConfirm(tr("treasury:rules.confirm_delete", { name: r.label ?? r.keywords }))) remove.mutate(r.id); }}>{tr("treasury:common.delete")}</Button></>}</td>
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
        <DialogHeader><DialogTitle className="text-sm">{rule ? tr("treasury:rules.edit_title") : tr("treasury:rules.new_title")}</DialogTitle>
          <DialogDescription className="text-xs">{tr("treasury:rules.dialog_help")}</DialogDescription></DialogHeader>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1 sm:col-span-2"><Label htmlFor="rule-keywords" className="text-xs">{tr("treasury:rules.keywords")}</Label>
            <Input id="rule-keywords" className="text-xs font-mono" placeholder={tr("treasury:rules.keywords_example")} value={f.keywords} onChange={(e) => setF({ ...f, keywords: e.target.value })} /></div>
          <div className="space-y-1"><Label htmlFor="rule-direction" className="text-xs">{tr("treasury:common.direction")}</Label>
            <select id="rule-direction" className="w-full h-9 rounded-md border border-input bg-background px-2 text-xs" value={f.direction} onChange={(e) => setF({ ...f, direction: e.target.value as StatementRule["direction"] })}>
              <option value="out">{tr("treasury:rules.out_help")}</option><option value="in">{tr("treasury:rules.in_help")}</option><option value="any">{tr("treasury:rules.any")}</option>
            </select></div>
          <div className="space-y-1"><Label htmlFor="rule-priority" className="text-xs">{tr("treasury:rules.priority_range")}</Label>
            <Input id="rule-priority" inputMode="numeric" className="text-xs text-right" value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })} /></div>
          <div className="space-y-1 sm:col-span-2"><Label htmlFor="rule-gl" className="text-xs">{tr("treasury:rules.counter")}</Label>
            <select id="rule-gl" className="w-full min-w-0 h-9 rounded-md border border-input bg-background px-2 text-xs" value={f.gl} onChange={(e) => setF({ ...f, gl: e.target.value })}>
              <option value="">{tr("treasury:rules.choose")}</option>{counters.map((g) => <option key={g.id} value={g.id}>{g.code} — {g.name}</option>)}
            </select></div>
          <div className="space-y-1 sm:col-span-2"><Label htmlFor="rule-label" className="text-xs">{tr("treasury:rules.entry_label_help")}</Label>
            <Input id="rule-label" className="text-xs" value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} /></div>
        </div>
        <DialogFooter><Button size="sm" variant="outline" onClick={onClose}>{tr("treasury:common.cancel")}</Button>
          <Button size="sm" disabled={!ok || save.isPending} onClick={() => save.mutate({ id: rule?.id, keywords: f.keywords, direction: f.direction, gl_account_id: f.gl, label: f.label, priority, is_active: rule?.is_active ?? true }, { onSuccess: onClose })}>
            {save.isPending ? <Loader2 className="w-3 h-3 animate-spin" /> : tr("treasury:common.save")}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
