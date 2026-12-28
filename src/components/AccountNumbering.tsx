import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { ExportButtons } from "@/components/ExportButtons";
import { LedgerList, text } from "@/components/ledger-grid";
import { StatusBadge } from "@/components/StatusBadge";
import { useAuth } from "@/contexts/AuthContext";
import { useCodeCompletions, useCodeSettings, useCompletionAction, useSaveCodeSettings, type CodeCompletion, type CompletionRow } from "@/hooks/use-account-codes";
import { useImportSettings } from "@/hooks/use-chart-import";
import { useMyAccess } from "@/hooks/use-my-access";
import { CODE_LENGTHS, DEFAULT_CODE_LENGTH, FREE_CODES, completeCode, type CodeSettings } from "@/lib/account-code";
import { formatDate, formatDateTime } from "@/lib/locale-format";
import { cn } from "@/lib/utils";
import { tr } from "@/i18n";

/*
 * Numérotation des comptes généraux (audit 70, décisions N1 à N4) : longueur de la société, puis complément contrôlé
 * d'un plan déjà utilisé (simulation, anomalies, application par une autre personne).
 */
const select = "h-8 rounded-md border border-input bg-background px-2 text-xs";
/** Exemple parlant pour chaque longueur : 2442 (matériel de bureau et informatique), 24 pour les plans très courts. */
const example = (length: number) => (length > 4 ? "2442" : "24");

export function CodeLengthSelect({ id, value, onChange, free = true, disabled }: {
  id: string; value: number | null; onChange: (v: number | null) => void; free?: boolean; disabled?: boolean;
}) {
  return (
    <select id={id} className={cn(select, "max-w-full")} value={value ?? ""} disabled={disabled} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}>
      {free && <option value="">{tr("gl:numbering.free")}</option>}
      {CODE_LENGTHS.map((n) => <option key={n} value={n}>{tr("gl:numbering.n_characters", { n })}</option>)}
    </select>
  );
}

export function AccountNumbering() {
  useTranslation("gl");
  const { data: access } = useMyAccess();
  const can = (code: string) => (access?.permissions ?? []).includes(code);
  const canEdit = can("accounting.chart_admin");
  const { data: saved, isError, error, isPending } = useCodeSettings();
  const save = useSaveCodeSettings();
  const [draft, setDraft] = useState<CodeSettings>(FREE_CODES);
  useEffect(() => { if (saved) setDraft(saved); }, [saved]);
  const same = saved?.code_length === draft.code_length && saved?.allow_letters === draft.allow_letters;

  return (
    <section aria-label={tr("gl:numbering.title")} className="bg-card border border-border rounded-lg p-5 space-y-4" data-testid="account-numbering">
      <div className="space-y-1">
        <h3 className="text-sm font-semibold">{tr("gl:numbering.title")}</h3>
        <p className="max-w-2xl text-xs text-muted-foreground">{tr("gl:numbering.intro")}</p>
      </div>
      {isError ? <p className="text-xs text-destructive" role="alert">{(error as Error).message}</p> : (
        <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
          <div className="space-y-1"><Label className="block text-xs" htmlFor="code-length">{tr("gl:numbering.length")}</Label>
            <CodeLengthSelect id="code-length" value={draft.code_length} disabled={!canEdit || isPending} onChange={(code_length) => setDraft({ ...draft, code_length })} /></div>
          <label className="flex h-8 items-center gap-2 text-xs"><Switch checked={draft.allow_letters} disabled={!canEdit || isPending} aria-label={tr("gl:numbering.letters")}
            onCheckedChange={(allow_letters) => setDraft({ ...draft, allow_letters })} />{tr("gl:numbering.letters")}</label>
          <p className="flex h-8 items-center text-xs text-muted-foreground" data-testid="code-example">
            {draft.code_length == null ? tr("gl:numbering.example_free") : tr("gl:numbering.example", { typed: example(draft.code_length), stored: completeCode(example(draft.code_length), draft) })}</p>
          {canEdit && <Button size="sm" className="h-8 text-xs" disabled={same || isPending || save.isPending} onClick={() => save.mutate(draft)}>{tr("gl:numbering.save")}</Button>}
        </div>
      )}
      {!canEdit && access && <p className="text-xs text-muted-foreground">{tr("gl:numbering.admin_only")}</p>}
      {can("accounting.reclassify") && saved && <CompleteCodes settings={saved} />}
    </section>
  );
}

function CompleteCodes({ settings }: { settings: CodeSettings }) {
  const { user } = useAuth();
  const { data: completions = [] } = useCodeCompletions(true);
  const { data: rules } = useImportSettings();
  const strict = rules?.migration_second_person ?? true;
  const [length, setLength] = useState<number | null>(settings.code_length ?? DEFAULT_CODE_LENGTH);
  const [reason, setReason] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const simulate = useCompletionAction("simulate_gl_code_completion", (v: { length: number | null; reason: string }) => ({ _length: v.length, _reason: v.reason }), () => tr("gl:numbering.simulated"));
  const apply = useCompletionAction("apply_gl_code_completion", (id: string) => ({ _completion: id }), (d) => tr("gl:numbering.applied", { n: d?.comptes_completes ?? 0 }));
  const cancel = useCompletionAction("cancel_gl_code_completion", (id: string) => ({ _completion: id }), () => tr("gl:numbering.cancelled"));
  const current = completions.find((c) => c.id === selected) ?? completions.find((c) => c.status === "simulated") ?? null;
  const own = current?.status === "simulated" && strict && current.simulated_by === user?.id;
  const status = (c: CodeCompletion): [string, string] => c.status === "simulated" ? ["warning", tr("gl:numbering.status_simulated")]
    : c.status === "applied" ? ["success", tr("gl:numbering.status_applied")] : ["neutral", tr("gl:numbering.status_cancelled")];

  return (
    <div className="space-y-3 border-t border-border pt-4">
      <div className="space-y-1">
        <h4 className="text-xs font-semibold">{tr("gl:numbering.complete_title")}</h4>
        <p className="max-w-2xl text-xs text-muted-foreground">{tr("gl:numbering.complete_intro")}</p>
      </div>
      <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); simulate.mutate({ length, reason: reason.trim() }, { onSuccess: (id) => { setSelected(String(id)); setReason(""); } }); }}>
        <div className="space-y-1"><Label className="block text-xs" htmlFor="complete-length">{tr("gl:numbering.target")}</Label>
          <CodeLengthSelect id="complete-length" value={length} onChange={setLength} free={false} /></div>
        <div className="min-w-0 flex-1 basis-56 space-y-1 sm:max-w-sm"><Label className="text-xs" htmlFor="complete-reason">{tr("gl:numbering.reason")}</Label>
          <Input id="complete-reason" className="h-8 text-xs" value={reason} onChange={(e) => setReason(e.target.value)} /></div>
        <Button type="submit" size="sm" variant="outline" className="h-8 text-xs" disabled={!length || !reason.trim() || simulate.isPending}>{tr("gl:numbering.simulate")}</Button>
      </form>

      {current && (
        <div className="space-y-2" data-testid="code-completion">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="flex flex-wrap items-center gap-2 text-xs" data-testid="code-completion-summary">
              <StatusBadge status={status(current)[0]} label={status(current)[1]} /> <span className="font-medium">{current.reason}</span>
              <span className="text-muted-foreground">{tr("gl:numbering.summary", { n: current.plan.filter((r) => r.action === "complete").length, length: current.target_length, blocking: current.blocking })}</span>
            </p>
            <div className="flex flex-wrap gap-2">
              <ExportButtons label={tr("gl:numbering.export")} filename="numeros-de-compte" sheetName="Simulation" rows={current.plan.map((r) => ({ ...r, problem: r.problem ?? "" }))}
                columns={[{ key: "old_code", header: tr("gl:numbering.old") }, { key: "new_code", header: tr("gl:numbering.new") }, { key: "name", header: tr("gl:numbering.name"), width: 40 }, { key: "problem", header: tr("gl:numbering.problem"), width: 50 }]} />
              {current.status === "simulated" && <Button size="sm" variant="outline" className="h-8 text-xs" disabled={cancel.isPending} onClick={() => cancel.mutate(current.id)}>{tr("gl:numbering.cancel")}</Button>}
              {current.status === "simulated" && <Button size="sm" className="h-8 text-xs" disabled={current.blocking > 0 || own || apply.isPending} onClick={() => apply.mutate(current.id)}>{tr("gl:numbering.apply")}</Button>}
            </div>
          </div>
          {own && <p className="text-xs text-muted-foreground">{tr("gl:numbering.other_person")}</p>}
          <LedgerList<CompletionRow> id="gl-code-completion" rows={current.plan} rowKey={(r) => r.account_id} scope={current.id} rowTestId="code-completion-row" label={tr("gl:numbering.complete_title")} empty="—"
            columns={[
              { key: "old", label: tr("gl:numbering.old"), kind: "primary", cellClassName: "font-mono", text: (r) => r.old_code },
              { key: "new", label: tr("gl:numbering.new"), cellClassName: "font-mono font-medium", text: (r) => r.new_code },
              text("name", tr("gl:numbering.name"), (r) => r.name, { wide: true }),
              { key: "problem", label: tr("gl:numbering.problem"), wide: true, filter: "values", text: (r) => r.problem, cell: (r) => <span className={cn(r.problem && "text-destructive")}>{r.problem ?? ""}</span> },
            ]} />
        </div>
      )}
      {completions.length > 0 && (
        <LedgerList<CodeCompletion> id="gl-code-completions" rows={completions} rowKey={(c) => c.id} onRow={(c) => setSelected(c.id)} rowClass={(c) => (current?.id === c.id ? "bg-primary/5" : undefined)} label={tr("gl:numbering.history")} empty="—"
          columns={[
            { key: "at", label: tr("gl:numbering.simulated_at"), kind: "primary", text: (c) => formatDate(c.simulated_at), sort: (c) => c.simulated_at,
              cell: (c) => <Button type="button" variant="link" className="h-auto min-h-11 max-w-full justify-start whitespace-normal p-0 text-left md:min-h-0" onClick={(e) => { e.stopPropagation(); setSelected(c.id); }}>{formatDateTime(c.simulated_at)}</Button> },
            text("reason", tr("gl:numbering.reason"), (c) => c.reason, { wide: true }),
            text("length", tr("gl:numbering.length"), (c) => String(c.target_length)),
            { key: "status", label: tr("gl:numbering.status"), filter: "values", text: (c) => status(c)[1], cell: (c) => <StatusBadge status={status(c)[0]} label={status(c)[1]} /> },
          ]} />
      )}
    </div>
  );
}
