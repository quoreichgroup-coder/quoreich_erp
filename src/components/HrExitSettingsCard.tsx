import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/contexts/AuthContext";
import { useMyAccess } from "@/hooks/use-my-access";
import { useHrMovementReferences, useHrPayrollComponents } from "@/hooks/use-hr-data";
import { useHrTimeTypes } from "@/hooks/use-hr-time";
import { useConfirmHrExitSettings, useHrExitSettings, useSaveHrExitSettings } from "@/hooks/use-hr-exit";
import { EMPTY_EXIT_SETTINGS, settingsIssue, type HrExitBand, type HrExitSettings } from "@/lib/hr-exit";
import { formatDate } from "@/lib/locale-format";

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
      <h2 id="hr-exit-settings-title" className="text-sm font-semibold">Règles de sortie des salariés</h2>
      <p className="mt-1 text-xs text-muted-foreground">Le solde de tout compte est calculé à partir des règles de la société.
        Aucune valeur légale n’est proposée : saisissez celles de votre texte de référence (code du travail, convention collective, accord),
        puis faites-les valider par une personne habilitée à approuver la paie. Toute modification annule la validation.</p>
    </div>

    <fieldset className="space-y-3"><legend className="text-sm font-medium">Indemnité de congés non pris</legend>
      <div className="grid gap-3 md:grid-cols-2">
        <div className="space-y-1"><Label htmlFor="exit-leave-component">Rubrique de l’indemnité de congés</Label>
          <select id="exit-leave-component" disabled={!canEdit} className={field} value={value.leave_component_id ?? ""}
            onChange={(e) => set({ leave_component_id: e.target.value || null })}>
            <option value="">Aucune (congés non payés à la sortie)</option>
            {earnings.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.label}</option>)}
          </select></div>
        <div className="space-y-1"><Label htmlFor="exit-leave-divisor">Jours par mois (diviseur du salaire de base)</Label>
          <input id="exit-leave-divisor" inputMode="decimal" disabled={!canEdit} className={field} value={text("divisor", value.leave_daily_divisor)}
            onChange={(e) => setText("divisor", e.target.value)} /></div>
        <div className="space-y-1"><Label htmlFor="exit-leave-method">Méthode de calcul</Label>
          <select id="exit-leave-method" disabled={!canEdit} className={field} value={value.leave_method}
            onChange={(e) => set({ leave_method: e.target.value as HrExitSettings["leave_method"] })}>
            <option value="daily_rate">Maintien du salaire (taux journalier)</option>
            <option value="best_of_tenth">Le plus favorable : maintien ou dixième</option>
          </select></div>
        {value.leave_method === "best_of_tenth" && <div className="space-y-1">
          <Label htmlFor="exit-leave-tenth">Période de référence du dixième (mois)</Label>
          <input id="exit-leave-tenth" inputMode="numeric" disabled={!canEdit} className={field} value={text("tenth", value.leave_tenth_months)}
            onChange={(e) => setText("tenth", e.target.value)} /></div>}
      </div>
      <fieldset className="space-y-1"><legend className="text-sm">Congés payés à la sortie</legend>
        {!leaveTypes.length && <p className="text-xs text-muted-foreground">Aucun type de congé en jours avec solde suivi (Temps et absences).</p>}
        <div className="flex flex-wrap gap-3">{leaveTypes.map((t) => <label key={t.id} className="flex items-center gap-1.5 text-sm">
          <input type="checkbox" disabled={!canEdit} checked={value.leave_type_ids.includes(t.id!)}
            onChange={(e) => set({ leave_type_ids: e.target.checked ? [...value.leave_type_ids, t.id!] : value.leave_type_ids.filter((id) => id !== t.id) })} />
          {t.code} · {t.label}</label>)}</div></fieldset>
    </fieldset>

    <fieldset className="space-y-3"><legend className="text-sm font-medium">Indemnité de départ</legend>
      <p className="text-xs text-muted-foreground">Montant = assiette × Σ (années d’ancienneté dans la tranche × taux). Assiette = moyenne du brut des derniers mois de paie comptabilisée.
        Sans barème, l’indemnité est saisie à la préparation.</p>
      <div className="grid gap-3 md:grid-cols-2">
        <div className="space-y-1"><Label htmlFor="exit-severance-component">Rubrique de l’indemnité de départ</Label>
          <select id="exit-severance-component" disabled={!canEdit} className={field} value={value.severance_component_id ?? ""}
            onChange={(e) => set({ severance_component_id: e.target.value || null })}>
            <option value="">Aucune</option>
            {earnings.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.label}</option>)}
          </select></div>
        <div className="space-y-1"><Label htmlFor="exit-severance-months">Assiette : nombre de mois de paie</Label>
          <input id="exit-severance-months" inputMode="numeric" disabled={!canEdit} className={field} value={text("base-months", value.severance_base_months)}
            onChange={(e) => setText("base-months", e.target.value)} /></div>
      </div>
      {bands.length > 0 && <div className="overflow-x-auto"><table className="w-full text-sm">
        <thead><tr className="text-left text-xs text-muted-foreground"><th className="py-1">Ancienneté</th><th>Jusqu’à (ans, vide = au-delà)</th><th>Taux par année (% de l’assiette)</th><th /></tr></thead>
        <tbody>{bands.map((b, i) => <tr key={i}>
          <td className="py-1 pr-2">À partir de {Number.isFinite(b.from_years) ? show(b.from_years) : "?"} an(s)</td>
          <td className="pr-2"><input aria-label={`Fin de la tranche ${i + 1}`} inputMode="decimal" disabled={!canEdit} className={field}
            value={text(`band-to-${i}`, value.severance_bands[i]?.to_years ?? null)} onChange={(e) => setText(`band-to-${i}`, e.target.value)} /></td>
          <td className="pr-2"><input aria-label={`Taux de la tranche ${i + 1}`} inputMode="decimal" disabled={!canEdit} className={field}
            value={text(`band-rate-${i}`, value.severance_bands[i]?.rate_pct ?? null)} onChange={(e) => setText(`band-rate-${i}`, e.target.value)} /></td>
          <td>{canEdit && <Button type="button" size="sm" variant="ghost" onClick={() => removeBand(i)}>Retirer</Button>}</td>
        </tr>)}</tbody></table></div>}
      {canEdit && <Button type="button" size="sm" variant="outline" onClick={addBand}>Ajouter une tranche</Button>}
      <fieldset className="space-y-1"><legend className="text-sm">Motifs de sortie qui ouvrent droit (aucun coché = tous)</legend>
        {!reasons.length && <p className="text-xs text-muted-foreground">Aucun motif dans les référentiels RH.</p>}
        <div className="flex flex-wrap gap-3">{reasons.map((r) => <label key={r.code} className="flex items-center gap-1.5 text-sm">
          <input type="checkbox" disabled={!canEdit} checked={value.severance_reason_codes.includes(r.code)}
            onChange={(e) => set({ severance_reason_codes: e.target.checked ? [...value.severance_reason_codes, r.code] : value.severance_reason_codes.filter((c) => c !== r.code) })} />
          {r.label}</label>)}</div></fieldset>
    </fieldset>

    <fieldset className="grid gap-3 md:grid-cols-2"><legend className="text-sm font-medium">Source des règles</legend>
      <div className="space-y-1"><Label htmlFor="exit-rules-reference">Texte de référence (loi, convention, accord, article)</Label>
        <input id="exit-rules-reference" disabled={!canEdit} className={field} value={value.rules_reference ?? ""}
          onChange={(e) => set({ rules_reference: e.target.value })} /></div>
      <div className="space-y-1"><Label htmlFor="exit-rules-effective">Applicable à partir du</Label>
        <input id="exit-rules-effective" type="date" disabled={!canEdit} className={field} value={value.rules_effective_from ?? ""}
          onChange={(e) => set({ rules_effective_from: e.target.value || null })} /></div>
    </fieldset>

    {dirty && issue && <p className="text-xs text-warning">{issue}</p>}
    <div className="flex flex-wrap items-center gap-2">
      {canEdit && <Button size="sm" disabled={!dirty || !!issue || save.isPending}
        onClick={() => save.mutate(candidate, { onSuccess: reset })}>Enregistrer</Button>}
      {canEdit && dirty && <Button size="sm" variant="ghost" onClick={reset}>Annuler les modifications</Button>}
      {hasRules && !dirty && (current.data?.validated_at
        ? <span className="text-xs text-success" data-testid="exit-rules-state">Règles validées le {formatDate(current.data.validated_at)}</span>
        : <span className="text-xs text-warning" data-testid="exit-rules-state">Règles non validées : aucun solde ne peut être calculé.</span>)}
      {hasRules && !dirty && !current.data?.validated_at && canValidate && <Button size="sm" variant="outline"
        disabled={confirm.isPending || isAuthor}
        title={isAuthor ? "Vous êtes l'auteur de ces règles : une autre personne doit les valider." : undefined}
        onClick={() => confirm.mutate()}>Valider les règles</Button>}
    </div>
    {current.isError && <p role="alert" className="text-xs text-destructive">Lecture du paramétrage impossible.</p>}
  </section>;
}
