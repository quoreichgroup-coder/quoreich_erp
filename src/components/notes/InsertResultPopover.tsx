import { useEffect, useId, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Calculator } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import type { InsertResultProps } from "@/components/notes/InsertResult";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useLocaleFormat } from "@/hooks/use-locale-format";
import { useCalculationHistory, useSmartCalculations } from "@/hooks/use-smart-notes";
import { errorText } from "@/i18n/errors";
import { CalcError, evaluate, EXPRESSION_MAX, formatExpression, formatResult, normalizeExpression, plainResult, type CalcErrorCode } from "@/lib/calculator";
import { useMarkUnsaved } from "@/lib/mark-unsaved";
import { fitResult, INSERT_TARGETS } from "@/lib/note-insertion";

type Props = InsertResultProps & { module: string; userId: string };
interface Chosen { expression: string; value: string; rounded: boolean; unit: string | null }
const RECENT = 3;

export default function InsertResultPopover(props: Props) {
  const { t } = useTranslation("notes");
  const [open, setOpen] = useState(false);
  const title = t("insert.open", { field: props.label });
  return <Popover modal open={open} onOpenChange={setOpen}>
    <PopoverTrigger asChild><Button type="button" variant="ghost" size="icon" className="size-11 shrink-0 sm:size-8" aria-label={title} title={title}>
      <Calculator className="size-4" aria-hidden="true" /></Button></PopoverTrigger>
    <PopoverContent align="end" collisionPadding={8} aria-label={title} data-testid="insert-result"
      className="max-h-[var(--radix-popover-content-available-height)] w-80 max-w-[calc(100vw-1rem)] space-y-2 overflow-y-auto p-3">
      <InsertForm {...props} onDone={() => setOpen(false)} />
    </PopoverContent>
  </Popover>;
}

/** Calculer ou reprendre un résultat → aperçu → confirmation → champ du formulaire. Rien n'est enregistré ici. */
function InsertForm({ field, label, current, decimals, suffix, onInsert, module, userId, onDone }: Props & { onDone: () => void }) {
  const { t } = useTranslation(["notes", "common"]);
  const { locale } = useLocaleFormat();
  const id = useId();
  const qc = useQueryClient();
  const markUnsaved = useMarkUnsaved();
  const [text, setText] = useState("");
  const [chosen, setChosen] = useState<Chosen | null>(null);
  const [error, setError] = useState<CalcErrorCode | null>(null);
  const [checking, setChecking] = useState(false);
  const history = useSmartCalculations(module, true);
  const { add } = useCalculationHistory(module, userId);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const target = { ...INSERT_TARGETS[field], ...(decimals !== undefined && { decimals }) };
  const fit = chosen && fitResult(chosen, target);
  const recent = (history.data ?? []).map((c) => ({ ...c, value: c.result })).filter((c) => "value" in fitResult(c, target)).slice(0, RECENT);
  const unit = target.unit ? ` ${t(`calc.unit.${target.unit}`)}` : suffix ? ` ${suffix}` : "";

  const compute = () => {
    try {
      const expression = normalizeExpression(text, locale);
      const next = { expression, unit: null, ...evaluate(expression) };
      setChosen(next);
      setError(null);
      add.mutate({ mode: "standard", ...next }, { onError: () => { toast.warning(t("calc.not_kept")); } });
    } catch (e) {
      setChosen(null);
      if (!(e instanceof CalcError)) throw e;
      setError(e.code);
    }
  };
  const insert = async (value: string) => {
    // Le serveur revérifie l'activation et le droit au moment d'insérer : l'écran a pu rester ouvert longtemps.
    setChecking(true);
    const { error: refused } = await history.refetch();
    if (!mounted.current) return;
    setChecking(false);
    if (refused) {
      void qc.invalidateQueries({ queryKey: ["my-capabilities"] });
      void qc.invalidateQueries({ queryKey: ["my-access"] });
      return;
    }
    onInsert(plainResult(value, locale));
    markUnsaved();
    toast.success(t("insert.done", { field: label }));
    onDone();
  };

  return <>
    <p className="text-sm font-semibold">{label}</p>
    <div className="space-y-1"><Label htmlFor={`${id}-expression`}>{t("calc.expression")}</Label>
      <div className="flex gap-2">
        <Input id={`${id}-expression`} autoComplete="off" inputMode="text" maxLength={EXPRESSION_MAX} value={text} aria-invalid={error !== null}
          onChange={(event) => { setText(event.target.value); setChosen(null); setError(null); }}
          onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); compute(); } }} />
        <Button type="button" variant="outline" onClick={compute}>{t("calc.compute")}</Button>
      </div></div>
    {history.error ? <p role="alert" className="text-sm text-destructive">{errorText(history.error)}</p>
      : recent.length > 0 && !chosen && <div><p id={`${id}-recent`} className="text-xs text-muted-foreground">{t("insert.recent")}</p>
        <ul aria-labelledby={`${id}-recent`} className="divide-y divide-border">{recent.map((c) => <li key={c.id}>
          <button type="button" onClick={() => { setChosen(c); setError(null); }}
            className="min-h-11 w-full rounded-md px-2 py-1.5 text-left hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <span className="block truncate text-xs text-muted-foreground">{formatExpression(c.expression, locale)}</span>
            <span className="block truncate text-sm font-medium tabular-nums">{formatResult(c, locale)}{c.unit ? ` ${t(`calc.unit.${c.unit}`)}` : ""}</span>
          </button></li>)}</ul></div>}
    <div role="status" className="space-y-2">
      {error && <p className="text-sm text-destructive">{t(`calc.error.${error}`)}</p>}
      {fit && "refusal" in fit && <p className="text-sm text-destructive">{t(`insert.refusal.${fit.refusal}`)}</p>}
      {chosen && fit && "value" in fit && <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 rounded-md bg-muted p-2 text-sm tabular-nums">
        <dt>{t("insert.current")}</dt><dd className="text-right">{current.trim() ? `${current}${unit}` : t("insert.empty")}</dd>
        <dt className="font-semibold">{t("insert.new")}</dt><dd className="text-right font-semibold">{plainResult(fit.value, locale)}{unit}</dd>
        {(fit.rounded || chosen.rounded) && <dd className="col-span-2 text-xs text-muted-foreground">{t("insert.rounded", { result: formatResult(chosen, locale), count: target.decimals })}</dd>}
      </dl>}
    </div>
    {fit && "value" in fit && <>
      <Button type="button" className="w-full" disabled={checking || Boolean(history.error)} onClick={() => void insert(fit.value)}>{t("insert.confirm")}</Button>
      <p className="text-xs text-muted-foreground">{t("insert.not_saved")}</p>
    </>}
  </>;
}
