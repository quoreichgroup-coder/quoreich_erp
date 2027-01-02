import { useTranslation } from "react-i18next";
import { day, LedgerList, RIGHT, text } from "@/components/ledger-grid";
import { useMemo, useState } from "react";
import { Trans } from "react-i18next";
import { Loader2, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FxRevaluationPanel } from "@/components/FxRevaluationPanel";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { localIsoDate, formatNumber } from "@/lib/locale-format";
import { useMyAccess } from "@/hooks/use-my-access";
import { latestRatesFirst, useBaseCurrency, useCurrencySettings, useDeleteExchangeRate, useExchangeRates, useImportBceaoRates, useSaveExchangeRate } from "@/hooks/use-exchange-rates";

/*
 * Devises et cours (V124) : cours de référence (BCEAO / BEAC, non modifiables) et cours de la société. Le dernier cours
 * connu à la date d'une facture ou d'un paiement s'applique quand aucun n'est saisi sur la pièce.
 */
const fmtRate = (n: number) => formatNumber(Number(n), { maximumFractionDigits: 6 });

export function ExchangeRatesPanel() {
  const { t } = useTranslation("platform");
  const base = useBaseCurrency();
  const rates = useExchangeRates();
  const rows = useMemo(() => latestRatesFirst(rates.data ?? []), [rates.data]);
  const save = useSaveExchangeRate();
  const remove = useDeleteExchangeRate();
  const access = useMyAccess();
  const canEdit = access.data?.permissions.includes("currency.rates") ?? false;
  const { query: settings, save: saveSettings } = useCurrencySettings();
  const bceao = useImportBceaoRates();
  const [bceaoDate, setBceaoDate] = useState(localIsoDate());
  const cfg = settings.data ?? { reference_rate: "mid" as const, use_published_rates: true };
  const [form, setForm] = useState({ currency: "USD", rate_date: localIsoDate(), rate: "", source: "BCEAO" });
  const rateN = Number(form.rate.replace(",", "."));
  const valid = /^[A-Za-z]{3}$/.test(form.currency) && form.currency.toUpperCase() !== base && Number.isFinite(rateN) && rateN > 0 && Boolean(form.rate_date);

  return (
    <div className="space-y-4" data-testid="exchange-rates-panel">
      <div className="bg-card border border-border rounded-lg p-4 space-y-2">
        <h3 className="text-sm font-semibold">{t("exchange_rates.title")}</h3>
        <p className="text-xs text-muted-foreground">
          <Trans t={t} i18nKey="exchange_rates.description" values={{ base }} components={{ strong: <strong /> }} />
        </p>
      </div>
      <div className="bg-card border border-border rounded-lg p-4 space-y-3" data-testid="bceao-rates">
        <p className="text-xs font-medium">{t("exchange_rates.bceao_title")}</p>
        <div className="flex flex-wrap items-end gap-4">
          <label className="flex items-center gap-2 text-xs">
            <input type="checkbox" checked={cfg.use_published_rates} disabled={!canEdit || saveSettings.isPending}
              onChange={(e) => saveSettings.mutate({ reference_rate: cfg.reference_rate, use_published_rates: e.target.checked })} />
            {t("exchange_rates.use_published")}
          </label>
          <div className="space-y-1"><Label className="text-xs" htmlFor="fx-kind">{t("exchange_rates.reference_rate")}</Label>
            <select id="fx-kind" className="h-8 px-2 rounded-md border border-input bg-background text-xs" value={cfg.reference_rate} disabled={!canEdit || saveSettings.isPending}
              onChange={(e) => saveSettings.mutate({ reference_rate: e.target.value, use_published_rates: cfg.use_published_rates })}>
              <option value="mid">{t("exchange_rates.mid")}</option><option value="buy">{t("exchange_rates.buy")}</option><option value="sell">{t("exchange_rates.sell")}</option>
            </select></div>
          {canEdit && <div className="space-y-1"><Label className="text-xs" htmlFor="fx-bceao-date">{t("exchange_rates.import_for")}</Label>
            <div className="flex flex-wrap gap-2"><Input id="fx-bceao-date" type="date" className="h-8 text-xs w-40" value={bceaoDate} onChange={(e) => setBceaoDate(e.target.value)} />
              <Button size="sm" variant="outline" className="h-8 text-xs" disabled={bceao.isPending || !bceaoDate} data-testid="bceao-import"
                onClick={() => bceao.mutate(bceaoDate)}>{bceao.isPending && <Loader2 className="w-3 h-3 mr-1 animate-spin" />}{t("exchange_rates.import_bceao")}</Button></div></div>}
        </div>
        <p className="text-[11px] text-muted-foreground">{t("exchange_rates.bceao_help")}</p>
      </div>
      {canEdit && (
        <div className="bg-card border border-border rounded-lg p-4 flex flex-wrap items-end gap-3" data-testid="exchange-rate-form">
          <div className="space-y-1"><Label className="text-xs" htmlFor="fx-currency">{t("exchange_rates.currency_iso")}</Label>
            <Input id="fx-currency" className="h-8 text-xs w-24 uppercase" maxLength={3} value={form.currency} onChange={(e) => setForm((f) => ({ ...f, currency: e.target.value.toUpperCase() }))} /></div>
          <div className="space-y-1"><Label className="text-xs" htmlFor="fx-date">{t("exchange_rates.date")}</Label>
            <Input id="fx-date" type="date" className="h-8 text-xs w-40" value={form.rate_date} onChange={(e) => setForm((f) => ({ ...f, rate_date: e.target.value }))} /></div>
          <div className="space-y-1"><Label className="text-xs" htmlFor="fx-rate">{t("exchange_rates.rate_per_unit", { base })}</Label>
            <Input id="fx-rate" inputMode="decimal" className="h-8 text-xs w-32 text-right" value={form.rate} onChange={(e) => setForm((f) => ({ ...f, rate: e.target.value }))} /></div>
          <div className="space-y-1"><Label className="text-xs" htmlFor="fx-source">{t("exchange_rates.source")}</Label>
            <Input id="fx-source" className="h-8 text-xs w-40" value={form.source} onChange={(e) => setForm((f) => ({ ...f, source: e.target.value }))} /></div>
          <Button size="sm" className="h-8 text-xs" disabled={!valid || save.isPending} data-testid="exchange-rate-save"
            onClick={() => save.mutate({ currency: form.currency, rate_date: form.rate_date, rate: rateN, source: form.source }, { onSuccess: () => setForm((f) => ({ ...f, rate: "" })) })}>
            {t("exchange_rates.save")}</Button>
        </div>
      )}
      <div className="bg-card border border-border rounded-lg overflow-x-auto">
        <p className="px-4 pt-3 text-[11px] text-muted-foreground">{t("exchange_rates.latest_first")}</p>
        {rates.isLoading ? <div className="p-4"><Loader2 className="w-4 h-4 animate-spin" /></div> : (
          <LedgerList<NonNullable<typeof rates.data>[number]> id="exchange-rates" rows={rows} rowKey={(r) => r.id} testId="exchange-rates" label={t("exchange_rates.title")} empty={t("exchange_rates.none", { base })}
            columns={[
              text("currency", t("exchange_rates.currency"), (r) => r.currency, { kind: "primary", filter: "values", cellClassName: "font-mono" }), day("date", t("exchange_rates.date"), (r) => r.rate_date),
              { key: "rate", label: t("exchange_rates.rate_in", { base }), ...RIGHT, text: (r) => fmtRate(r.rate), sort: (r) => Number(r.rate) },
              { key: "spread", label: t("exchange_rates.buy_sell"), ...RIGHT, text: (r) => r.buy_rate != null ? `${fmtRate(r.buy_rate)} / ${fmtRate(Number(r.sell_rate))}` : "—" },
              text("source", t("exchange_rates.source"), (r) => r.source, { filter: "values" }), text("origin", t("exchange_rates.origin"), (r) => (r.tenant_id ? t("exchange_rates.origin_company") : t("exchange_rates.origin_reference")), { filter: "values" }),
              { key: "action", label: "", kind: "actions", pin: "end", cell: (r) => canEdit && r.tenant_id && (
                <Button size="icon" variant="ghost" className="md:h-7 md:w-7" aria-label={t("exchange_rates.delete", { currency: r.currency, rate_date: r.rate_date })}
                  disabled={remove.isPending} onClick={() => remove.mutate(r.id)}><Trash2 className="w-3.5 h-3.5" /></Button>) },
            ]} />
        )}
      </div>
      <FxRevaluationPanel />
    </div>
  );
}
