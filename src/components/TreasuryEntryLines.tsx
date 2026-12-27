import { Plus, Trash2 } from "lucide-react";
import { AnalyticSelectors } from "@/components/AnalyticSelectors";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useTaxCodes } from "@/hooks/use-tax-codes";
import { useCounterparts } from "@/hooks/use-treasury-entries";
import { entryTotals, newLine, type EntryLineDraft } from "@/lib/treasury-entry";
import { formatNumber } from "@/lib/locale-format";
import { tr } from "@/i18n";

const select = "h-9 w-full min-w-0 rounded-md border border-input bg-background px-2 text-xs";
const fmt = (n: number) => formatNumber(n, { maximumFractionDigits: 2 });

/** Contreparties d'un mouvement (V518) : compte, montant TTC, TVA, section ; une seule ligne dans le cas courant. */
export function TreasuryEntryLines({ lines, onChange, date, currency, idPrefix, amountLabel = tr("treasury:common.amount") }: {
  lines: EntryLineDraft[]; onChange: (lines: EntryLineDraft[]) => void; date: string; currency: string; idPrefix: string; amountLabel?: string;
}) {
  const accounts = useCounterparts();
  const { data: taxes = [] } = useTaxCodes();
  const active = taxes.filter((t) => t.active && Number(t.rate) > 0);
  const many = lines.length > 1;
  const set = (key: string, patch: Partial<EntryLineDraft>) => onChange(lines.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const name = (label: string, n: number) => (many ? tr("treasury:entry.of_line", { label, n: n + 1 }) : label);
  const totals = entryTotals(lines, (id) => Number(taxes.find((t) => t.id === id)?.rate ?? 0));
  return (
    <div className="space-y-3" data-testid={`${idPrefix}-lines`}>
      {lines.map((l, n) => (
        <div key={l.key} role="group" aria-label={tr("treasury:entry.line", { n: n + 1 })} className={many ? "space-y-3 rounded-md border border-border p-3" : "space-y-3"}>
          {many && <div className="flex items-center justify-between gap-2"><p className="text-xs font-semibold">{tr("treasury:entry.line", { n: n + 1 })}</p>
            <Button type="button" size="sm" variant="ghost" className="text-xs text-destructive max-md:min-h-11 max-md:min-w-11" aria-label={tr("treasury:entry.remove", { n: n + 1 })}
              onClick={() => onChange(lines.filter((x) => x.key !== l.key))}><Trash2 className="h-3.5 w-3.5" /></Button></div>}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 [&>*]:min-w-0">
            <div className="space-y-1.5 sm:col-span-2"><Label className="text-xs" htmlFor={`${idPrefix}-account-${l.key}`}>{name(tr("treasury:transactions.counter"), n)}</Label>
              <select id={`${idPrefix}-account-${l.key}`} className={select} value={l.account} onChange={(e) => set(l.key, { account: e.target.value })}>
                <option value="">{tr("treasury:transactions.choose_gl")}</option>
                {accounts.map((g) => <option key={g.id} value={g.id}>{g.code} — {g.name}</option>)}
              </select></div>
            <div className="space-y-1.5"><Label className="text-xs" htmlFor={`${idPrefix}-amount-${l.key}`}>{name(amountLabel, n)}</Label>
              <Input id={`${idPrefix}-amount-${l.key}`} inputMode="decimal" className="h-9 text-right text-xs tabular-nums" value={l.amount} onChange={(e) => set(l.key, { amount: e.target.value })} /></div>
            {active.length > 0 && <div className="space-y-1.5"><Label className="text-xs" htmlFor={`${idPrefix}-tax-${l.key}`}>{name(tr("treasury:entry.tax"), n)}</Label>
              <select id={`${idPrefix}-tax-${l.key}`} className={select} value={l.tax} onChange={(e) => set(l.key, { tax: e.target.value })}>
                <option value="">{tr("treasury:entry.no_tax")}</option>
                {active.map((t) => <option key={t.id} value={t.id}>{t.code} ({fmt(Number(t.rate))} %)</option>)}
              </select></div>}
            {many && <div className="space-y-1.5 sm:col-span-2"><Label className="text-xs" htmlFor={`${idPrefix}-label-${l.key}`}>{name(tr("treasury:entry.detail"), n)}</Label>
              <Input id={`${idPrefix}-label-${l.key}`} className="h-9 text-xs" value={l.label} onChange={(e) => set(l.key, { label: e.target.value })} /></div>}
          </div>
          <AnalyticSelectors idPrefix={`${idPrefix}-${l.key}`} date={date} value={l.sections} onChange={(axis, value) => set(l.key, { sections: { ...l.sections, [axis]: value } })} />
        </div>
      ))}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button type="button" size="sm" variant="outline" className="gap-1 text-xs max-md:min-h-11" onClick={() => onChange([...lines, newLine()])}><Plus className="h-3.5 w-3.5" />{tr("treasury:entry.add")}</Button>
        {(many || totals.tax !== 0) && <p className="text-xs tabular-nums" data-testid={`${idPrefix}-total`}>
          {totals.tax !== 0 && <span className="text-muted-foreground">{tr("treasury:entry.breakdown", { net: fmt(totals.net), tax: fmt(totals.tax) })} · </span>}
          <span className="font-semibold">{tr("treasury:entry.total", { amount: fmt(totals.total), currency })}</span></p>}
      </div>
      {many && <p className="text-xs text-muted-foreground">{tr("treasury:entry.negative_help")}</p>}
    </div>
  );
}
