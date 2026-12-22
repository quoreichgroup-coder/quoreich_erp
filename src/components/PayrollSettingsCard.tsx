import { lazyValue, monthNames } from "@/i18n/lazy-value";
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { useTenantId } from "@/hooks/use-tenant";
import { useMyAccess } from "@/hooks/use-my-access";
import { useHrPayrollSettings, useSetPayrollYtdStartMonth } from "@/hooks/use-hr-data";
import { validatePayrollRules, type PayrollRules } from "@/lib/payroll-engine";
import { apiPost, apiPut, isApiEnabled } from "@/api/client";

import { tr } from "@/i18n";
import { formatDateTime } from "@/lib/locale-format";
type StoredTaxBand = { up_to: number | null; rate_pct: number };
type TaxBandInput = { upTo: string; ratePct: string };
function inputsFromStored(bands?: StoredTaxBand[] | null): TaxBandInput[] {
  if (!bands?.length) return [{ upTo: "", ratePct: "" }];
  return bands.map((band) => ({
    upTo: band.up_to == null ? "" : String(band.up_to),
    ratePct: String(band.rate_pct),
  }));
}

function sameTaxBands(a: StoredTaxBand[], b: StoredTaxBand[] | null | undefined): boolean {
  return !!b && a.length === b.length && a.every((band, index) =>
    band.up_to === b[index].up_to && band.rate_pct === b[index].rate_pct);
}

export function PayrollSettingsCard() {
  const qc = useQueryClient();
  const { data: tenantId } = useTenantId();
  const { data: access } = useMyAccess();
  const canEdit = (access?.permissions ?? []).includes("hr.payroll_settings");
  const { data, isLoading, isError, error, refetch } = useHrPayrollSettings();

  const [country, setCountry] = useState("");
  const [currency, setCurrency] = useState("");
  const [employeeRate, setEmployeeRate] = useState("");
  const [employeeCap, setEmployeeCap] = useState("");
  const [employerRate, setEmployerRate] = useState("");
  const [employerCap, setEmployerCap] = useState("");
  const [effectiveFrom, setEffectiveFrom] = useState("");
  const [reference, setReference] = useState("");
  const [bands, setBands] = useState<TaxBandInput[]>([{ upTo: "", ratePct: "" }]);
  const [proration, setProration] = useState<"calendar_days" | "thirty_days">("calendar_days");

  useEffect(() => {
    setProration(data?.proration_method === "thirty_days" ? "thirty_days" : "calendar_days");
    setCountry(data?.country_code?.trim() ?? "");
    setCurrency(data?.currency_code?.trim() ?? "");
    setEmployeeRate(data?.employee_contribution_pct == null ? "" : String(data.employee_contribution_pct));
    setEmployeeCap(data?.employee_contribution_cap == null ? "" : String(data.employee_contribution_cap));
    // V63 préremplissait 16,4 % ; ne jamais présenter cette ancienne valeur comme un taux vérifié.
    setEmployerRate(!data?.country_code || data.employer_contribution_pct == null ? "" : String(data.employer_contribution_pct));
    setEmployerCap(data?.employer_contribution_cap == null ? "" : String(data.employer_contribution_cap));
    setEffectiveFrom(data?.rules_effective_from ?? "");
    setReference(data?.rules_reference ?? "");
    setBands(inputsFromStored(data?.income_tax_bands));
  }, [data]);

  const parsedBands = useMemo(() => bands.map((band) => ({
    up_to: band.upTo.trim() ? Number(band.upTo) : null,
    rate_pct: Number(band.ratePct),
  })), [bands]);
  const rules: PayrollRules = {
    employeeSocialRate: Number(employeeRate) / 100,
    employerSocialRate: Number(employerRate) / 100,
    employeeSocialCap: employeeCap.trim() ? Number(employeeCap) : null,
    employerSocialCap: employerCap.trim() ? Number(employerCap) : null,
    taxBands: parsedBands.map((band) => ({ upTo: band.up_to, rate: band.rate_pct / 100 })),
  };
  const valid = /^[A-Z]{2}$/.test(country.trim().toUpperCase())
    && /^[A-Z]{3}$/.test(currency.trim().toUpperCase())
    && employeeRate.trim() !== ""
    && employerRate.trim() !== ""
    && bands.every((band) => band.ratePct.trim() !== "" && (!band.upTo.trim() || Number(band.upTo) > 0))
    && !!effectiveFrom
    && !!reference.trim()
    && validatePayrollRules(rules);

  const save = useMutation({
    mutationFn: async () => {
      const payload = {
        country_code: country.trim().toUpperCase(),
        currency_code: currency.trim().toUpperCase(),
        employee_contribution_pct: Number(employeeRate),
        employee_contribution_cap: employeeCap.trim() ? Number(employeeCap) : null,
        employer_contribution_pct: Number(employerRate),
        employer_contribution_cap: employerCap.trim() ? Number(employerCap) : null,
        income_tax_bands: parsedBands,
        rules_effective_from: effectiveFrom,
        rules_reference: reference.trim(),
        proration_method: proration,
      };
      if (isApiEnabled()) return apiPut("/api/v1/hr/payroll/settings", payload);
      const { data: row, error } = await (supabase as any).from("hr_payroll_settings").upsert({
        tenant_id: tenantId,
        country_code: country.trim().toUpperCase(),
        currency_code: currency.trim().toUpperCase(),
        employee_contribution_pct: Number(employeeRate),
        employee_contribution_cap: employeeCap.trim() ? Number(employeeCap) : null,
        employer_contribution_pct: Number(employerRate),
        employer_contribution_cap: employerCap.trim() ? Number(employerCap) : null,
        income_tax_bands: parsedBands,
        rules_effective_from: effectiveFrom,
        rules_reference: reference.trim(),
        proration_method: proration,
        updated_at: new Date().toISOString(),
      }, { onConflict: "tenant_id" }).select("tenant_id");
      if (error) throw error;
      if (!row?.length) throw new Error(tr("hr:payroll_settings_card.droit_modifier_les_parametres_de_paie"));
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["hr-payroll-settings", tenantId] });
      toast.success(tr("hr:payroll_settings_card.baremes_enregistres_confirmez_les_apres_"));
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const confirm = useMutation({
    mutationFn: async () => {
      if (isApiEnabled()) return apiPost("/api/v1/hr/payroll/settings/confirm", {});
      const { error } = await (supabase as any).rpc("confirm_payroll_rules");
      if (error) throw error;
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["hr-payroll-settings", tenantId] });
      toast.success(tr("hr:payroll_settings_card.baremes_confirmes_pour_les_prochains_cal"));
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const isDirty = !!data && (
    country.trim().toUpperCase() !== data.country_code?.trim()
    || currency.trim().toUpperCase() !== data.currency_code?.trim()
    || Number(employeeRate) !== Number(data.employee_contribution_pct)
    || (employeeCap.trim() ? Number(employeeCap) : null) !== data.employee_contribution_cap
    || Number(employerRate) !== Number(data.employer_contribution_pct)
    || (employerCap.trim() ? Number(employerCap) : null) !== data.employer_contribution_cap
    || effectiveFrom !== data.rules_effective_from
    || reference.trim() !== (data.rules_reference ?? "")
    || !sameTaxBands(parsedBands, data.income_tax_bands)
    || proration !== (data.proration_method === "thirty_days" ? "thirty_days" : "calendar_days")
  );
  const ready = !!data?.rules_validated_at && !isDirty;

  return (
    <section aria-label={tr("hr:payroll_settings_card.baremes_de_paie_par_pays")} className="bg-card border border-border rounded-lg p-4 space-y-4">
      <div className="flex min-w-0 flex-col items-start justify-between gap-3 sm:flex-row">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold">{tr("hr:payroll_settings_card.regles_actuelles_format_initial")}</h2>
          <p className="text-xs text-muted-foreground mt-1">{tr("hr:payroll_settings_card.utilisees_tant_qu_aucune_version_datee")}</p>
        </div>
        {ready
          ? <Badge className="shrink-0 bg-success/10 text-success">{tr("hr:payroll_settings_card.confirmes")}{" "}{data?.country_code}</Badge>
          : <Badge className="shrink-0" variant="outline">{tr("hr:payroll_settings_card.a_configurer_ou_confirmer")}</Badge>}
      </div>

      {isError && <div role="alert" className="flex items-center justify-between gap-3 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-xs flex-wrap">
        <span className="text-destructive">{tr("hr:payroll_settings_card.les_parametres_de_paie_n_ont")}{error instanceof Error ? ` : ${error.message}` : "."}{" "}{tr("hr:payroll_settings_card.enregistrement_bloque_pour_eviter_d_ecra")}</span>
        <Button type="button" size="sm" variant="outline" className="h-7 text-xs" onClick={() => void refetch()}>{tr("hr:payroll_settings_card.reessayer")}</Button>
      </div>}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Field id="pay-country-code" label={tr("hr:payroll_settings_card.code_pays_iso_3166_1_alpha")} value={country} disabled={!canEdit || isLoading || isError} onChange={(v) => setCountry(v.toUpperCase().slice(0, 2))} placeholder={tr("hr:payroll_settings_card.ex_bf")} />
        <Field id="pay-currency-code" label={tr("hr:payroll_settings_card.devise_iso_4217")} value={currency} disabled={!canEdit || isLoading || isError} onChange={(v) => setCurrency(v.toUpperCase().slice(0, 3))} placeholder={tr("hr:payroll_settings_card.ex_xof")} />
        <Field id="pay-employee-rate" label={tr("hr:payroll_settings_card.cotisation_salariale")} value={employeeRate} disabled={!canEdit || isLoading || isError} onChange={setEmployeeRate} type="number" />
        <Field id="pay-employee-cap" label={tr("hr:payroll_settings_card.plafond_salarie_facultatif")} value={employeeCap} disabled={!canEdit || isLoading || isError} onChange={setEmployeeCap} type="number" />
        <Field id="pay-employer-rate" label={tr("hr:payroll_settings_card.cotisation_employeur")} value={employerRate} disabled={!canEdit || isLoading || isError} onChange={setEmployerRate} type="number" />
        <Field id="pay-employer-cap" label={tr("hr:payroll_settings_card.plafond_employeur_facultatif")} value={employerCap} disabled={!canEdit || isLoading || isError} onChange={setEmployerCap} type="number" />
        <Field id="pay-effective-from" label={tr("hr:payroll_settings_card.date_d_effet")} value={effectiveFrom} disabled={!canEdit || isLoading || isError} onChange={setEffectiveFrom} type="date" />
        <div className="space-y-1.5">
          <Label htmlFor="pay-proration-method" className="text-xs">{tr("hr:payroll_settings_card.prorata_des_entrees_et_sorties_en")}</Label>
          <select id="pay-proration-method" value={proration} disabled={!canEdit || isLoading || isError}
            onChange={(e) => setProration(e.target.value === "thirty_days" ? "thirty_days" : "calendar_days")}
            className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs">
            <option value="calendar_days">{tr("hr:payroll_settings_card.jours_calendaires_du_mois")}</option>
            <option value="thirty_days">{tr("hr:payroll_settings_card.mois_de_30_jours")}</option>
          </select>
        </div>
        <div className="space-y-1.5 sm:col-span-2">
          <Label htmlFor="pay-rules-reference" className="text-xs">{tr("hr:payroll_settings_card.source_officielle_reference_juridique")}</Label>
          <Input id="pay-rules-reference" value={reference} disabled={!canEdit || isLoading || isError} onChange={(e) => setReference(e.target.value)} className="h-8 text-xs" placeholder={tr("hr:payroll_settings_card.autorite_texte_et_article_ou_url")} />
        </div>
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between flex-wrap">
          <div>
            <h3 className="text-xs font-medium">{tr("hr:payroll_settings_card.impot_progressif_sur_le_salaire_imposabl")}</h3>
            <p className="text-[11px] text-muted-foreground">{tr("hr:payroll_settings_card.saisissez_les_limites_superieures_dans_l")}</p>
          </div>
          {canEdit && <Button type="button" size="sm" variant="outline" className="h-7 text-xs" disabled={isError} onClick={() => setBands((rows) => [...rows, { upTo: "", ratePct: "" }])}>{tr("hr:payroll_settings_card.ajouter_une_tranche")}</Button>}
        </div>
        <div className="space-y-2">
          {bands.map((band, index) => (
            <div key={index} className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto] gap-2 items-end max-w-xl">
              <Field id={`pay-band-up-to-${index}`} label={tr("hr:payroll_settings_card.limite_superieure_v_vide_sans_limite", { v: index + 1 })} value={band.upTo} disabled={!canEdit || isError} onChange={(v) => setBands((rows) => rows.map((row, i) => i === index ? { ...row, upTo: v } : row))} type="number" />
              <Field id={`pay-band-rate-${index}`} label={tr("hr:payroll_settings_card.taux_marginal")} value={band.ratePct} disabled={!canEdit || isError} onChange={(v) => setBands((rows) => rows.map((row, i) => i === index ? { ...row, ratePct: v } : row))} type="number" />
              {canEdit && bands.length > 1 && <Button type="button" size="sm" variant="ghost" className="h-8 text-xs" aria-label={tr("hr:payroll_settings_card.supprimer_la_tranche_v", { v: index + 1 })} onClick={() => setBands((rows) => rows.filter((_, i) => i !== index))}>{tr("hr:payroll_settings_card.retirer")}</Button>}
            </div>
          ))}
        </div>
      </div>

      <div className="rounded-md border border-warning/30 bg-warning/5 p-3 text-[11px] text-muted-foreground">
        {tr("hr:payroll_settings_card.aucun_taux_legal_n_est_prerempli")}
      </div>

      {canEdit && <div className="flex flex-wrap gap-2">
        <Button size="sm" className="h-8 text-xs" disabled={!valid || isError || !tenantId || save.isPending} onClick={() => save.mutate()}>{save.isPending ? tr("hr:payroll_settings_card.enregistrement") : tr("hr:payroll_settings_card.enregistrer_les_regles")}</Button>
        <Button size="sm" variant="outline" className="h-8 text-xs" disabled={!valid || isError || !data || isDirty || ready || confirm.isPending || save.isPending} onClick={() => confirm.mutate()}>{confirm.isPending ? tr("hr:payroll_settings_card.confirmation") : tr("hr:payroll_settings_card.confirmer_les_baremes")}</Button>
      </div>}
      {!canEdit && <p className="text-[11px] text-muted-foreground">{tr("hr:payroll_settings_card.lecture_seule_le_droit_modifier_les")}</p>}
      {data?.rules_validated_at && <p className="text-[11px] text-muted-foreground">{tr("hr:payroll_settings_card.confirmes_le")}{" "}{formatDateTime(data.rules_validated_at)}{" "}{tr("hr:payroll_settings_card.reference_enregistree_sur_chaque_cycle_c")}</p>}
      <PayrollYtdStartMonth current={data?.ytd_start_month ?? 1} canEdit={canEdit && !!data && !isError} />
    </section>
  );
}

const MONTH_NAMES = lazyValue(() => monthNames());

/** V182 : réglage séparé des barèmes ; le modifier ne retire pas leur confirmation. */
function PayrollYtdStartMonth({ current, canEdit }: { current: number; canEdit: boolean }) {
  const [month, setMonth] = useState(current);
  useEffect(() => setMonth(current), [current]);
  const save = useSetPayrollYtdStartMonth();
  return <div className="rounded-md border p-3 space-y-2">
    <Label htmlFor="pay-ytd-start-month" className="text-xs">{tr("hr:payroll_settings_card.mois_de_depart_des_cumuls_annuels")}</Label>
    <div className="flex flex-wrap items-center gap-2">
      <select id="pay-ytd-start-month" value={month} disabled={!canEdit || save.isPending}
        onChange={(e) => setMonth(Number(e.target.value))} className="h-8 rounded-md border bg-background px-2 text-xs">
        {MONTH_NAMES.map((name, i) => <option key={name} value={i + 1}>{name}{i === 0 ? tr("hr:payroll_settings_card.annee_civile") : ""}</option>)}
      </select>
      {canEdit && <Button type="button" size="sm" variant="outline" className="h-8 text-xs" disabled={month === current || save.isPending}
        onClick={() => save.mutate(month, { onSuccess: () => toast.success(tr("hr:payroll_settings_card.mois_de_depart_des_cumuls_enregistre")), onError: (e: Error) => toast.error(e.message) })}>
        {tr("hr:payroll_settings_card.enregistrer_le_mois_de_depart")}
      </Button>}
    </div>
    <p className="text-[11px] text-muted-foreground">{tr("hr:payroll_settings_card.les_cumuls_du_bulletin_partent_de")}</p>
  </div>;
}

function Field({ id, label, value, onChange, disabled, type = "text", placeholder }: {
  id: string; label: string; value: string; onChange: (value: string) => void;
  disabled?: boolean; type?: string; placeholder?: string;
}) {
  return <div className="space-y-1.5">
    <Label htmlFor={id} className="text-xs">{label}</Label>
    <Input id={id} type={type} step={type === "number" ? "0.01" : undefined} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className="h-8 text-xs" />
  </div>;
}
