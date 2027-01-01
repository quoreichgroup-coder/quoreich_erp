import type { SelectHTMLAttributes } from "react";
import { useTranslation } from "react-i18next";
import { currencyChoices, useBaseCurrency, useExchangeRates } from "@/hooks/use-exchange-rates";
import { countryOptions } from "@/lib/countries";
import { INCOTERMS } from "@/lib/supplier";

type Props = Omit<SelectHTMLAttributes<HTMLSelectElement>, "onChange" | "value"> & { value: string; onChange: (value: string) => void; blank?: string };

/** Un code se choisit dans une liste : la saisie libre laissait passer un pays ou une devise qui n'existe pas. */
export function CountrySelect({ value, onChange, blank = "—", ...props }: Props) {
  const { t } = useTranslation("common");
  const { first, others } = countryOptions(value);
  return <select {...props} value={value} onChange={(e) => onChange(e.target.value)}>
    <option value="">{blank}</option>
    <optgroup label={t("countries.cfa_zone")}>{first.map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}</optgroup>
    <optgroup label={t("countries.others")}>{others.map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}</optgroup>
  </select>;
}

/** Devises dont la société a un cours, plus celle déjà enregistrée. Sans `blank`, la devise de la société est proposée. */
export function CurrencySelect({ value, onChange, blank, ...props }: Props) {
  const base = useBaseCurrency();
  const { data: rates = [] } = useExchangeRates();
  return <select {...props} value={value} onChange={(e) => onChange(e.target.value)}>
    {blank !== undefined && <option value="">{blank}</option>}
    {currencyChoices(base, rates, value || null).filter(Boolean).map((c) => <option key={c} value={c}>{c}</option>)}
  </select>;
}

export function IncotermSelect({ value, onChange, blank = "—", ...props }: Props) {
  const known = INCOTERMS.some((i) => i.code === value);
  return <select {...props} value={value} onChange={(e) => onChange(e.target.value)}>
    <option value="">{blank}</option>
    {value && !known && <option value={value}>{value}</option>}
    {INCOTERMS.map((i) => <option key={i.code} value={i.code}>{i.code} — {i.label}</option>)}
  </select>;
}
