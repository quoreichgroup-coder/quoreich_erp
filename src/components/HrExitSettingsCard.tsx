import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/contexts/AuthContext";
import { useMyAccess } from "@/hooks/use-my-access";
import { useHrMovementReferences, useHrPayrollComponents } from "@/hooks/use-hr-data";
import { useHrTimeTypes } from "@/hooks/use-hr-time";
import { useConfirmHrExitSettings, useHrExitSettings, useSaveHrExitSettings } from "@/hooks/use-hr-exit";
import { EMPTY_EXIT_SETTINGS, settingsIssue, type HrExitBand, type HrExitSettings, type HrExitYearCounting } from "@/lib/hr-exit";
import { formatDate } from "@/lib/locale-format";

import { tr } from "@/i18n";
const toNumber = (text: string): number | null => {
  const cleaned = text.replace(/\s/g, "").replace(",", ".");
  return cleaned === "" ? null : Number(cleaned);
};
const show = (n: number | null | undefined) => (n == null || !Number.isFinite(Number(n)) ? "" : String(n).replace(".", ","));

/**
 * MVP-15 : règles de sortie de la société (SAP : règle d'indemnité par pays ; Sage : rubriques et constantes).
 * Rien n'est pré-rempli ; un texte de référence et une date d'effet sont exigés ; une seconde personne valide.
 */
export function HrExitSettingsCard() {
  const { user } = useAuth();
  const { data: access } = useMyAccess();
  const perms = access?.permissions ?? [];
  const canEdit = perms.includes("hr.payroll_settings") && perms.includes("hr.view_sensitive");
  const canValidate = perms.includes("hr.approve_payroll_run");
  const current = useHrExitSettings();
  const components = useHrPayrollComponents();
  const types = useHrTimeTypes();
  const references = useHrMovementReferences();
  const save = useSaveHrExitSettings();
  const confirm = useConfirmHrExitSettings();
  const [draft, setDraft] = useState<HrExitSettings | null>(null);
  const [texts, setTexts] = useState<Record<string, string>>({});
  const value: HrExitSettings = { ...EMPTY_EXIT_SETTINGS, ...(draft ?? current.data ?? {}) };
  const set = (patch: Partial<HrExitSettings>) => setDraft({ ...value, ...patch });
  const text = (key: string, fallback: number | null) => texts[key] ?? show(fallback);
  const setText = (key: string, v: string) => { setTexts((t) => ({ ...t, [key]: v })); if (!draft) setDraft(value); };

  // Chaque tranche commence où finit la précédente : seuls la fin et le taux se saisissent.
  const bands: HrExitBand[] = value.severance_bands.map((b, i) => ({
    from_years: i === 0 ? 0 : (toNumber(text(`band-to-${i - 1}`, value.severance_bands[i - 1]?.to_years ?? null)) ?? NaN),
    to_years: toNumber(text(`band-to-${i}`, b.to_years)),
    rate_pct: toNumber(text(`band-rate-${i}`, b.rate_pct)) ?? NaN,
  }));
  const candidate: HrExitSettings = {
    ...value,
    leave_daily_divisor: toNumber(text("divisor", value.leave_daily_divisor)),
    leave_tenth_months: value.leave_method === "best_of_tenth" ? toNumber(text("tenth", value.leave_tenth_months)) : null,
    severance_base_months: toNumber(text("base-months", value.severance_base_months)),
    severance_min_years: toNumber(text("min-years", value.severance_min_years)),
    severance_bands: bands,
  };
  const issue = settingsIssue(candidate);
  const dirty = draft != null;
  const hasRules = !!current.data && (!!current.data.leave_component_id || (current.data.severance_bands ?? []).length > 0);
  const earnings = (components.data ?? []).filter((c) => c.active && c.kind === "earning");
  const leaveTypes = (types.data ?? []).filter((t) => t.kind === "leave" && t.unit === "day" && t.tracks_balance);
  const reasons = (references.data ?? []).filter((r) => r.kind === "reason_code" && r.active);
  const field = "h-9 w-full rounded-md border border-input bg-background px-2 text-sm";
  const reset = () => { setDraft(null); setTexts({}); };
  const isAuthor = !!user && current.data?.updated_by === user.id;

  const addBand = () => {
    setTexts({});
    set({ severance_bands: [...bands, { from_years: bands.length ? (bands[bands.length - 1].to_years ?? NaN) : 0, to_years: null, rate_pct: NaN }] });
  };
  const removeBand = (i: number) => {
    setTexts({});
    set({ severance_bands: bands.filter((_, j) => j !== i) });
  };

  return <section className="space-y-4 rounded-lg border border-border bg-card p-4" aria-labelledby="hr-exit-settings-title">
    <div>
      <h2 id="hr-exit-settings-title" className="text-sm font-semibold">{tr("hr:hr_exit_settings_card.regles_de_sortie_des_salaries")}</h2>
      <p className="mt-1 text-xs text-muted-foreground">{tr("hr:hr_exit_settings_card.le_solde_de_tout_compte_est")}</p>
    </div>

    <fieldset className="space-y-3"><legend className="text-sm font-medium">{tr("hr:hr_exit_settings_card.indemnite_de_conges_non_pris")}</legend>
      <div className="grid gap-3 md:grid-cols-2">
        <div className="space-y-1"><Label htmlFor="exit-leave-component">{tr("hr:hr_exit_settings_card.rubrique_de_l_indemnite_de_conges")}</Label>
          <select id="exit-leave-component" disabled={!canEdit} className={field} value={value.leave_component_id ?? ""}
            onChange={(e) => set({ leave_component_id: e.target.value || null })}>
            <option value="">{tr("hr:hr_exit_settings_card.aucune_conges_non_payes_a_la")}</option>
            {earnings.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.label}</option>)}
          </select></div>
        <div className="space-y-1"><Label htmlFor="exit-leave-divisor">{tr("hr:hr_exit_settings_card.jours_par_mois_diviseur_du_salaire")}</Label>
          <input id="exit-leave-divisor" inputMode="decimal" disabled={!canEdit} className={field} value={text("divisor", value.leave_daily_divisor)}
            onChange={(e) => setText("divisor", e.target.value)} /></div>
        <div className="space-y-1"><Label htmlFor="exit-leave-method">{tr("hr:hr_exit_settings_card.methode_de_calcul")}</Label>
          <select id="exit-leave-method" disabled={!canEdit} className={field} value={value.leave_method}
            onChange={(e) => set({ leave_method: e.target.value as HrExitSettings["leave_method"] })}>
            <option value="daily_rate">{tr("hr:hr_exit_settings_card.maintien_du_salaire_taux_journalier")}</option>
            <option value="best_of_tenth">{tr("hr:hr_exit_settings_card.le_plus_favorable_maintien_ou_dixieme")}</option>
          </select></div>
        {value.leave_method === "best_of_tenth" && <div className="space-y-1">
          <Label htmlFor="exit-leave-tenth">{tr("hr:hr_exit_settings_card.periode_de_reference_du_dixieme_mois")}</Label>
          <input id="exit-leave-tenth" inputMode="numeric" disabled={!canEdit} className={field} value={text("tenth", value.leave_tenth_months)}
            onChange={(e) => setText("tenth", e.target.value)} /></div>}
      </div>
      <fieldset className="space-y-1"><legend className="text-sm">{tr("hr:hr_exit_settings_card.conges_payes_a_la_sortie")}</legend>
        {!leaveTypes.length && <p className="text-xs text-muted-foreground">{tr("hr:hr_exit_settings_card.aucun_type_de_conge_en_jours")}</p>}
        <div className="flex flex-wrap gap-3">{leaveTypes.map((t) => <label key={t.id} className="flex items-center gap-1.5 text-sm">
          <input type="checkbox" disabled={!canEdit} checked={value.leave_type_ids.includes(t.id!)}
            onChange={(e) => set({ leave_type_ids: e.target.checked ? [...value.leave_type_ids, t.id!] : value.leave_type_ids.filter((id) => id !== t.id) })} />
          {t.code} · {t.label}</label>)}</div></fieldset>
    </fieldset>

    <fieldset className="space-y-3"><legend className="text-sm font-medium">{tr("hr:hr_exit_settings_card.indemnite_de_depart")}</legend>
      <p className="text-xs text-muted-foreground">{tr("hr:hr_exit_settings_card.montant_assiette_annees_d_anciennete_dan")}</p>
      <div className="grid gap-3 md:grid-cols-2">
        <div className="space-y-1"><Label htmlFor="exit-severance-component">{tr("hr:hr_exit_settings_card.rubrique_de_l_indemnite_de_depart")}</Label>
          <select id="exit-severance-component" disabled={!canEdit} className={field} value={value.severance_component_id ?? ""}
            onChange={(e) => set({ severance_component_id: e.target.value || null })}>
            <option value="">{tr("hr:hr_exit_settings_card.aucune")}</option>
            {earnings.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.label}</option>)}
          </select></div>
        <div className="space-y-1"><Label htmlFor="exit-severance-months">{tr("hr:hr_exit_settings_card.assiette_nombre_de_mois_de_paie")}</Label>
          <input id="exit-severance-months" inputMode="numeric" disabled={!canEdit} className={field} value={text("base-months", value.severance_base_months)}
            onChange={(e) => setText("base-months", e.target.value)} /></div>
        <div className="space-y-1"><Label htmlFor="exit-severance-min-years">{tr("hr:hr_exit_settings_card.anciennete_minimale_ans")}</Label>
          <input id="exit-severance-min-years" inputMode="decimal" disabled={!canEdit} className={field} value={text("min-years", value.severance_min_years)}
            onChange={(e) => setText("min-years", e.target.value)} /></div>
        <div className="space-y-1"><Label htmlFor="exit-severance-counting">{tr("hr:hr_exit_settings_card.decompte_des_annees")}</Label>
          <select id="exit-severance-counting" disabled={!canEdit} className={field} value={value.severance_year_counting ?? "prorata"}
            onChange={(e) => set({ severance_year_counting: e.target.value as HrExitYearCounting })}>
            <option value="prorata">{tr("hr:hr_exit_settings_card.decompte_prorata")}</option>
            <option value="completed_months">{tr("hr:hr_exit_settings_card.decompte_mois_complets")}</option>
            <option value="completed_years">{tr("hr:hr_exit_settings_card.decompte_annees_completes")}</option>
          </select></div>
      </div>
      <p className="text-xs text-muted-foreground">{tr("hr:hr_exit_settings_card.aide_seuil_et_decompte")}</p>
      {bands.length > 0 && <div className="overflow-x-auto"><table className="w-full text-sm">
        <thead><tr className="text-left text-xs text-muted-foreground"><th className="py-1">{tr("hr:hr_exit_settings_card.anciennete")}</th><th>{tr("hr:hr_exit_settings_card.jusqu_a_ans_vide_au_dela")}</th><th>{tr("hr:hr_exit_settings_card.taux_par_annee_de_l_assiette")}</th><th /></tr></thead>
        <tbody>{bands.map((b, i) => <tr key={i}>
          <td className="py-1 pr-2">{tr("hr:hr_exit_settings_card.a_partir_de")}{" "}{Number.isFinite(b.from_years) ? show(b.from_years) : "?"}{" "}{tr("hr:hr_exit_settings_card.an_s")}</td>
          <td className="pr-2"><input aria-label={tr("hr:hr_exit_settings_card.fin_de_la_tranche_v", { v: i + 1 })} inputMode="decimal" disabled={!canEdit} className={field}
            value={text(`band-to-${i}`, value.severance_bands[i]?.to_years ?? null)} onChange={(e) => setText(`band-to-${i}`, e.target.value)} /></td>
          <td className="pr-2"><input aria-label={tr("hr:hr_exit_settings_card.taux_de_la_tranche_v", { v: i + 1 })} inputMode="decimal" disabled={!canEdit} className={field}
            value={text(`band-rate-${i}`, value.severance_bands[i]?.rate_pct ?? null)} onChange={(e) => setText(`band-rate-${i}`, e.target.value)} /></td>
          <td>{canEdit && <Button type="button" size="sm" variant="ghost" onClick={() => removeBand(i)}>{tr("hr:hr_exit_settings_card.retirer")}</Button>}</td>
        </tr>)}</tbody></table></div>}
      {canEdit && <Button type="button" size="sm" variant="outline" onClick={addBand}>{tr("hr:hr_exit_settings_card.ajouter_une_tranche")}</Button>}
      <fieldset className="space-y-1"><legend className="text-sm">{tr("hr:hr_exit_settings_card.motifs_de_sortie_qui_ouvrent_droit")}</legend>
        {!reasons.length && <p className="text-xs text-muted-foreground">{tr("hr:hr_exit_settings_card.aucun_motif_dans_les_referentiels_rh")}</p>}
        <div className="flex flex-wrap gap-3">{reasons.map((r) => <label key={r.code} className="flex items-center gap-1.5 text-sm">
          <input type="checkbox" disabled={!canEdit} checked={value.severance_reason_codes.includes(r.code)}
            onChange={(e) => set({ severance_reason_codes: e.target.checked ? [...value.severance_reason_codes, r.code] : value.severance_reason_codes.filter((c) => c !== r.code) })} />
          {r.label}</label>)}</div></fieldset>
    </fieldset>

    <fieldset className="grid gap-3 md:grid-cols-2"><legend className="text-sm font-medium">{tr("hr:hr_exit_settings_card.source_des_regles")}</legend>
      <div className="space-y-1"><Label htmlFor="exit-rules-reference">{tr("hr:hr_exit_settings_card.texte_de_reference_loi_convention_accord")}</Label>
        <input id="exit-rules-reference" disabled={!canEdit} className={field} value={value.rules_reference ?? ""}
          onChange={(e) => set({ rules_reference: e.target.value })} /></div>
      <div className="space-y-1"><Label htmlFor="exit-rules-effective">{tr("hr:hr_exit_settings_card.applicable_a_partir_du")}</Label>
        <input id="exit-rules-effective" type="date" disabled={!canEdit} className={field} value={value.rules_effective_from ?? ""}
          onChange={(e) => set({ rules_effective_from: e.target.value || null })} /></div>
    </fieldset>

    {dirty && issue && <p className="text-xs text-warning">{issue}</p>}
    <div className="flex flex-wrap items-center gap-2">
      {canEdit && <Button size="sm" disabled={!dirty || !!issue || save.isPending}
        onClick={() => save.mutate(candidate, { onSuccess: reset })}>{tr("hr:hr_exit_settings_card.enregistrer")}</Button>}
      {canEdit && dirty && <Button size="sm" variant="ghost" onClick={reset}>{tr("hr:hr_exit_settings_card.annuler_les_modifications")}</Button>}
      {hasRules && !dirty && (current.data?.validated_at
        ? <span className="text-xs text-success" data-testid="exit-rules-state">{tr("hr:hr_exit_settings_card.regles_validees_le")}{" "}{formatDate(current.data.validated_at)}</span>
        : <span className="text-xs text-warning" data-testid="exit-rules-state">{tr("hr:hr_exit_settings_card.regles_non_validees_aucun_solde_ne")}</span>)}
      {hasRules && !dirty && !current.data?.validated_at && canValidate && <Button size="sm" variant="outline"
        disabled={confirm.isPending || isAuthor}
        title={isAuthor ? tr("hr:hr_exit_settings_card.vous_etes_l_auteur_de_ces") : undefined}
        onClick={() => confirm.mutate()}>{tr("hr:hr_exit_settings_card.valider_les_regles")}</Button>}
    </div>
    {current.isError && <p role="alert" className="text-xs text-destructive">{tr("hr:hr_exit_settings_card.lecture_du_parametrage_impossible")}</p>}
  </section>;
}
