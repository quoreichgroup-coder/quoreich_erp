import { useId, useRef, useState, type ReactNode } from "react";
import { Copy, Delete, Eraser, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useLocaleFormat } from "@/hooks/use-locale-format";
import { useCalculationHistory, useSmartCalculations } from "@/hooks/use-smart-notes";
import { errorText } from "@/i18n/errors";
import { appConfirm } from "@/lib/app-dialogs";
import {
  CALC_MODES, CalcError, commercialExpressions, conversionExpression, DIMENSIONS, evaluate, EXPRESSION_MAX, formatExpression, formatResult, keypad, normalizeExpression,
  PERCENT_KINDS, percentExpression, plainResult, timeExpression, UNITS, type CalcErrorCode, type CalcMode, type CalcValue, type Dimension, type PercentKind,
} from "@/lib/calculator";

interface Outcome extends CalcValue { expression: string; unit: string | null; details?: { label: "net" | "tax_amount" | "total"; value: string }[] }
const START = { expression: "", quantity: "", price: "", discount: "", tax: "", kind: "of" as PercentKind, a: "", b: "", from: "", to: "", nextDay: false, value: "", dimension: "mass" as Dimension, unitFrom: "kg", unitTo: "g" };

/** Calculatrice indicative : rien n'est envoyé à un document, le résultat disparaît à la moindre modification. */
export function Calculator({ module, userId, active }: { module: string; userId: string; active: boolean }) {
  const { t } = useTranslation(["notes", "common"]);
  const { decimal, locale } = useLocaleFormat();
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState<CalcMode>("standard");
  const [form, setForm] = useState(START);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [error, setError] = useState<CalcErrorCode | null>(null);
  const history = useSmartCalculations(module, active);
  const { add, clear } = useCalculationHistory(module, userId);

  const reset = () => { setOutcome(null); setError(null); };
  const set = (patch: Partial<typeof START>) => { setForm((f) => ({ ...f, ...patch })); reset(); };
  const unitLabel = (unit: string | null) => (unit ? ` ${t(`calc.unit.${unit}`)}` : "");

  const read = (): Outcome => {
    const one = (expression: string, unit: string | null = null): Outcome => ({ expression, unit, ...evaluate(expression) });
    switch (mode) {
      case "standard": return one(normalizeExpression(form.expression, locale));
      case "percent": return one(percentExpression(form.kind, form.a, form.b, locale), form.kind === "of" ? null : "%");
      case "time": return one(timeExpression(form.from, form.to, form.nextDay), "h");
      case "conversion": return one(conversionExpression(form.value, form.dimension, form.unitFrom, form.unitTo, locale), form.unitTo);
      case "commercial": {
        const { net, tax, total } = commercialExpressions(form, locale);
        const result = one(total);
        if (!tax) return result;
        return { ...result, details: [{ label: "net", value: evaluate(net).value }, { label: "tax_amount", value: evaluate(tax).value }, { label: "total", value: result.value }] };
      }
    }
  };
  const compute = () => {
    try {
      const next = read();
      setOutcome(next);
      setError(null);
      add.mutate({ mode, expression: next.expression, value: next.value, rounded: next.rounded, unit: next.unit }, { onError: () => { toast.warning(t("calc.not_kept")); } });
    } catch (e) {
      setOutcome(null);
      setError(e instanceof CalcError ? e.code : "invalid");
    }
  };
  const copy = async (value: string) => {
    try { await navigator.clipboard.writeText(plainResult(value, locale)); toast.success(t("calc.copied")); } catch { toast.error(t("copy_failed")); }
  };
  const reuse = (expression: string) => { setMode("standard"); set({ expression: formatExpression(expression, locale) }); input.current?.focus(); };

  /** Touche du clavier affiché : écrit à la place du curseur. */
  const press = (key: string | null) => {
    const field = input.current;
    const start = field?.selectionStart ?? form.expression.length;
    const end = field?.selectionEnd ?? start;
    const from = key === null && start === end ? Math.max(0, start - 1) : start;
    const next = form.expression.slice(0, from) + (key ?? "") + form.expression.slice(end);
    if (next.length > EXPRESSION_MAX) return;
    set({ expression: next });
    requestAnimationFrame(() => field?.setSelectionRange(from + (key?.length ?? 0), from + (key?.length ?? 0)));
  };

  const field = (name: "quantity" | "price" | "discount" | "tax" | "a" | "b" | "value", hint?: string) => <div className="grid min-w-0 content-start gap-1">
    <Label htmlFor={`${id}-${name}`}>{t(`calc.${name}`)}</Label>
    <Input id={`${id}-${name}`} inputMode="decimal" autoComplete="off" maxLength={40} value={form[name]} aria-describedby={hint ? `${id}-${name}-hint` : undefined}
      onChange={(event) => set({ [name]: event.target.value })} />
    {hint && <p id={`${id}-${name}-hint`} className="text-xs text-muted-foreground">{hint}</p>}
  </div>;
  const time = (name: "from" | "to", label: string) => <div className="grid gap-1"><Label htmlFor={`${id}-${name}`}>{label}</Label>
    <Input id={`${id}-${name}`} type="time" value={form[name]} onChange={(event) => set({ [name]: event.target.value })} /></div>;
  const select = (name: string, label: string, value: string, options: readonly string[], text: (option: string) => string, onChange: (value: string) => void) =>
    <div className="grid min-w-0 gap-1"><Label htmlFor={`${id}-${name}`}>{label}</Label>
      <Select value={value} onValueChange={onChange}><SelectTrigger id={`${id}-${name}`}><SelectValue /></SelectTrigger>
        <SelectContent>{options.map((option) => <SelectItem key={option} value={option}>{text(option)}</SelectItem>)}</SelectContent></Select></div>;

  const units = Object.keys(UNITS[form.dimension]);
  const unitText = (unit: string) => t(`calc.unit.${unit}`);
  const fields: Record<CalcMode, () => ReactNode> = {
    standard: () => <div className="space-y-2">
      <Label htmlFor={`${id}-expression`} className="sr-only">{t("calc.expression")}</Label>
      <Input ref={input} id={`${id}-expression`} autoComplete="off" spellCheck={false} maxLength={EXPRESSION_MAX} className="text-right text-lg tabular-nums" value={form.expression}
        aria-invalid={error !== null} onChange={(event) => set({ expression: event.target.value })} />
      <div role="group" aria-label={t("calc.keypad")} className="grid grid-cols-4 gap-1.5">
        {keypad(locale).map((key) =>
          <Button key={key} type="button" variant="outline" className="h-11 px-0 text-base sm:h-9" onClick={() => press(key)}>{key}</Button>)}
        <Button type="button" variant="outline" className="h-11 px-0 sm:h-9" aria-label={t("calc.backspace")} onClick={() => press(null)}><Delete className="size-4" aria-hidden="true" /></Button>
        <Button type="button" variant="outline" className="h-11 px-0 sm:h-9" aria-label={t("calc.clear")} onClick={() => set({ expression: "" })}><Eraser className="size-4" aria-hidden="true" /></Button>
      </div>
    </div>,
    commercial: () => <div className="grid grid-cols-2 gap-3">{field("quantity")}{field("price")}{field("discount")}{field("tax", t("calc.tax_hint"))}</div>,
    percent: () => <div className="space-y-3">
      {select("kind", t("calc.kind_label"), form.kind, PERCENT_KINDS, (kind) => t(`calc.kind.${kind}`), (kind) => set({ kind: kind as PercentKind }))}
      <div className="grid grid-cols-2 gap-3">{field("a")}{field("b")}</div></div>,
    time: () => <div className="space-y-3"><div className="grid grid-cols-2 gap-3">{time("from", t("calc.start"))}{time("to", t("calc.end"))}</div>
      <label className="flex min-h-11 items-center gap-2 text-sm sm:min-h-9"><Checkbox checked={form.nextDay} onCheckedChange={(checked) => set({ nextDay: checked === true })} />{t("calc.next_day")}</label></div>,
    conversion: () => <div className="space-y-3">
      {select("dimension", t("calc.dimension_label"), form.dimension, DIMENSIONS, (d) => t(`calc.dimension.${d}`), (d) => {
        const [from, to] = Object.keys(UNITS[d as Dimension]);
        set({ dimension: d as Dimension, unitFrom: from, unitTo: to });
      })}
      {field("value")}
      <div className="grid grid-cols-2 gap-3">{select("from", t("calc.from"), form.unitFrom, units, unitText, (unitFrom) => set({ unitFrom }))}
        {select("to", t("calc.to"), form.unitTo, units, unitText, (unitTo) => set({ unitTo }))}</div></div>,
  };
  // Une durée est saisie à la minute : ses minutes sont toujours entières.
  const minutes = outcome && mode === "time" ? Math.round(Number(outcome.value) * 60) : null;

  return <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain p-3">
    <div role="group" aria-label={t("calc.mode_label")} className="flex shrink-0 flex-wrap gap-1.5">
      {CALC_MODES.map((m) => <Button key={m} type="button" size="sm" variant={m === mode ? "default" : "outline"} aria-pressed={m === mode} onClick={() => { setMode(m); reset(); }}>{t(`calc.mode.${m}`)}</Button>)}
    </div>
    <form className="shrink-0 space-y-3" onSubmit={(event) => { event.preventDefault(); compute(); }}>
      {fields[mode]()}
      <Button type="submit" className="w-full">{t("calc.compute")}</Button>
    </form>
    <div role="status" data-testid="calculator-result" className="shrink-0">
      {error && <p className="text-sm text-destructive">{t(`calc.error.${error}`)}</p>}
      {outcome && <div className="space-y-2 rounded-md bg-muted p-3">
        <p className="break-words text-xs text-muted-foreground">{formatExpression(outcome.expression, locale)}</p>
        {outcome.details && <dl className="grid grid-cols-[1fr_auto] gap-x-3 text-sm tabular-nums">{outcome.details.map((d) => <div key={d.label} className="contents"><dt>{t(`calc.${d.label}`)}</dt><dd className="text-right">{decimal(d.value)}</dd></div>)}</dl>}
        <div className="flex items-center justify-between gap-2">
          <p className="min-w-0 break-words text-xl font-semibold tabular-nums">{formatResult(outcome, locale)}{unitLabel(outcome.unit)}</p>
          <Button type="button" variant="ghost" size="icon" className="size-11 shrink-0 sm:size-9" aria-label={t("calc.copy")} title={t("calc.copy")} onClick={() => void copy(outcome.value)}><Copy className="size-4" aria-hidden="true" /></Button>
        </div>
        {minutes !== null && <p className="text-sm">{t("calc.duration", { hours: Math.floor(minutes / 60), minutes: minutes % 60 })}</p>}
        <p className="text-xs text-muted-foreground">{outcome.rounded ? `${t("calc.rounded")} ` : ""}{t("calc.indicative")}</p>
      </div>}
    </div>
    <section aria-labelledby={`${id}-history`} className="shrink-0 border-t border-border pt-3">
      <div className="flex items-center justify-between gap-2"><h3 id={`${id}-history`} className="text-sm font-semibold">{t("calc.history")}</h3>
        {Boolean(history.data?.length) && <Button type="button" variant="ghost" size="sm" disabled={clear.isPending}
          onClick={async () => { if (await appConfirm(t("calc.forget_all_confirm"))) clear.mutate(undefined, { onError: (e) => { toast.error(errorText(e)); } }); }}>{t("calc.forget_all")}</Button>}</div>
      <p className="text-xs text-muted-foreground">{t("calc.history_hint")}</p>
      {history.error ? <div role="alert" className="mt-2 space-y-2 text-sm"><p>{errorText(history.error)}</p><Button type="button" size="sm" variant="outline" onClick={() => void history.refetch()}>{t("common:actions.retry")}</Button></div>
        : history.data?.length === 0 ? <p className="mt-2 text-sm text-muted-foreground">{t("calc.history_empty")}</p>
          : <ul className="mt-1 divide-y divide-border">{history.data?.map((c) => {
            const expression = formatExpression(c.expression, locale);
            return <li key={c.id} className="flex items-center gap-1">
              <button type="button" aria-label={t("calc.reuse", { expression })} title={t("calc.reuse", { expression })} onClick={() => reuse(c.expression)}
                className="min-h-11 min-w-0 flex-1 rounded-md px-2 py-1.5 text-left hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <span className="block truncate text-xs text-muted-foreground">{expression}</span>
                <span className="block truncate text-sm font-medium tabular-nums">{formatResult({ value: c.result, rounded: c.rounded }, locale)}{unitLabel(c.unit)}</span></button>
              <Button type="button" variant="ghost" size="icon" className="size-11 shrink-0 sm:size-9" disabled={clear.isPending} aria-label={t("calc.forget", { expression })} title={t("calc.forget", { expression })}
                onClick={() => clear.mutate(c.id, { onError: (e) => { toast.error(errorText(e)); } })}><Trash2 className="size-4" aria-hidden="true" /></Button>
            </li>;
          })}</ul>}
    </section>
  </div>;
}
