import { useTranslation } from "react-i18next";
import { useRef, useState } from "react";
import { Loader2, Plus } from "lucide-react";
import { LedgerList, text } from "@/components/ledger-grid";
import { SidePanelContent } from "@/components/ui/side-panel";
import { useTaxCodes } from "@/hooks/use-tax-codes";
import { useCounterparts } from "@/hooks/use-treasury-entries";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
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
  const { data: taxes = [] } = useTaxCodes();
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
        <LedgerList<StatementRule> id="treasury-statement-rules" rows={rules} rowKey={(x) => x.id} rowTestId="statement-rule-row" label={tr("treasury:rules.title")} empty={tr("treasury:rules.none")}
          columns={[text("keywords", tr("treasury:rules.keywords_label"), (x) => x.keywords.split("|").join(" · "), { kind: "primary", wide: true, cellClassName: "font-mono" }), text("direction", tr("treasury:common.direction"), (x) => DIRECTION[x.direction], { filter: "values" }),
            text("account", tr("treasury:common.account"), (x) => (x.gl_account ? `${x.gl_account.code} — ${x.gl_account.name}` : "")), text("tax", tr("treasury:entry.tax"), (x) => taxes.find((t) => t.id === x.tax_code_id)?.code),
            text("label", tr("treasury:rules.entry_label"), (x) => x.label ?? tr("treasury:rules.bank_label")),
            { key: "priority", label: tr("treasury:rules.priority"), headClassName: "text-right", cellClassName: "text-right tabular-nums", text: (x) => String(x.priority), sort: (x) => x.priority, cell: (x) => x.priority },
            { key: "active", label: tr("treasury:rules.active"), text: (x) => (x.is_active ? tr("treasury:common.yes") : tr("treasury:common.no")), cell: (x) => <Switch aria-label={tr("treasury:rules.active_named", { name: x.label ?? x.keywords })} checked={x.is_active} disabled={!canEdit || save.isPending} onCheckedChange={(v) => save.mutate({ ...x, is_active: v })} /> },
            ...(canEdit ? [{ key: "actions", label: tr("treasury:common.action"), kind: "actions" as const, pin: "end" as const, cellClassName: "text-right", cell: (x: StatementRule) => <div className="flex flex-wrap justify-end gap-1">
              <Button size="sm" variant="outline" className="text-xs max-md:min-h-11" onClick={(e) => { trigger.current = e.currentTarget; setEditing(x); }}>{tr("treasury:common.edit")}</Button>
              <Button size="sm" variant="ghost" className="text-xs text-destructive max-md:min-h-11" disabled={remove.isPending}
                onClick={async () => { if (await appConfirm(tr("treasury:rules.confirm_delete", { name: x.label ?? x.keywords }))) remove.mutate(x.id); }}>{tr("treasury:common.delete")}</Button></div> }] : [])]} />)}
      {editing && <RuleDialog rule={editing === "new" ? null : editing} returnFocusRef={trigger} onClose={() => setEditing(null)} />}
    </section>
  );
}

function RuleDialog({ rule, onClose, returnFocusRef }: { rule: StatementRule | null; onClose: () => void; returnFocusRef: React.RefObject<HTMLButtonElement | null> }) {
  const { data: taxes = [] } = useTaxCodes();
  const save = useSaveStatementRule();
  // Contrepartie : compte de détail ouvert à la saisie ; ni trésorerie, ni client, ni fournisseur (D4).
  const counters = useCounterparts();
  const [f, setF] = useState({ keywords: rule?.keywords ?? "", direction: rule?.direction ?? "out", gl: rule?.gl_account_id ?? "", tax: rule?.tax_code_id ?? "", label: rule?.label ?? "", priority: String(rule?.priority ?? 100) });
  const priority = Number(f.priority);
  const ok = f.keywords.trim() !== "" && f.gl !== "" && Number.isInteger(priority) && priority >= 0 && priority <= 1000;
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <SidePanelContent size="form" className="max-sm:[&_input]:min-h-11 max-sm:[&_input]:text-base max-sm:[&_select]:min-h-11 max-sm:[&_select]:text-base" returnFocusRef={returnFocusRef}>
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
          <div className="space-y-1 sm:col-span-2"><Label htmlFor="rule-tax" className="text-xs">{tr("treasury:rules.tax")}</Label>
            <select id="rule-tax" className="w-full min-w-0 h-9 rounded-md border border-input bg-background px-2 text-xs" value={f.tax} onChange={(e) => setF({ ...f, tax: e.target.value })}>
              <option value="">{tr("treasury:entry.no_tax")}</option>{taxes.filter((x) => x.active || x.id === f.tax).map((x) => <option key={x.id} value={x.id}>{x.code} — {x.name}</option>)}
            </select></div>
          <div className="space-y-1 sm:col-span-2"><Label htmlFor="rule-label" className="text-xs">{tr("treasury:rules.entry_label_help")}</Label>
            <Input id="rule-label" className="text-xs" value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} /></div>
        </div>
        <DialogFooter><Button size="sm" variant="outline" onClick={onClose}>{tr("treasury:common.cancel")}</Button>
          <Button size="sm" disabled={!ok || save.isPending} onClick={() => save.mutate({ id: rule?.id, keywords: f.keywords, direction: f.direction, gl_account_id: f.gl, tax_code_id: f.tax || null, label: f.label, priority, is_active: rule?.is_active ?? true }, { onSuccess: onClose })}>
            {save.isPending ? <Loader2 className="w-3 h-3 animate-spin" /> : tr("treasury:common.save")}</Button></DialogFooter>
      </SidePanelContent>
    </Dialog>
  );
}
