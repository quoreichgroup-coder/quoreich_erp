import { lazyValue } from "@/i18n/lazy-value";
import { Table, TableHeader, TableBody, TableHead, TableRow, TableCell } from "@/components/ui/table";
import { useId, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useMyAccess } from "@/hooks/use-my-access";
import { useHrMovementReferences, useHrPayrollSettings } from "@/hooks/use-hr-data";
import {
  useArchivePayrollRuleVersion, useDeletePayrollRuleVersion, usePayrollRuleVersions, useSavePayrollRuleVersion,
  useValidatePayrollRuleVersion, type PayrollContribution, type PayrollRuleVersion,
} from "@/hooks/use-payroll-rules";
import { hrErrorMessage } from "@/lib/hr-error-message";
import { payrollRuleDraftIssues } from "@/lib/payroll-rule-draft";
import { dateFr } from "@/lib/document-pdf";

import { tr } from "@/i18n";
const STATUS: Record<string, [string, "default" | "outline" | "secondary"]> = lazyValue(() => ({
  draft: [tr("hr:payroll_rule_versions_panel.brouillon"), "outline"], validated: [tr("hr:payroll_rule_versions_panel.validee"), "default"], archived: [tr("hr:payroll_rule_versions_panel.archivee_2"), "secondary"],
}));

function blankVersion(): PayrollRuleVersion {
  return {
    country_code: "", currency_code: "", effective_from: "", reference: "", notes: null,
    proration_method: "calendar_days", rounding_unit: 1, rounding_mode: "nearest", taxable_rounding_unit: null,
    income_tax_bands: [{ up_to: null, rate_pct: 0 }], tax_abatements: [], family_reductions: [], family_max_dependents: null,
    contributions: [],
  };
}

function blankContribution(order: number): PayrollContribution {
  return {
    code: "", label: "", organism: null, employee_rate_pct: 0, employer_rate_pct: 0, base_floor: null,
    employee_ceiling: null, employer_ceiling: null, deductible_from_tax: true, payable_account_code: null,
    employer_account_code: null, sort_order: order,
  };
}

/** Copie modifiable d'une version (sans identifiant ni statut) : une nouvelle loi = une nouvelle version. */
function copyOf(v: PayrollRuleVersion): PayrollRuleVersion {
  return {
    country_code: v.country_code, currency_code: v.currency_code, effective_from: "", reference: "", notes: null,
    proration_method: v.proration_method, rounding_unit: Number(v.rounding_unit), rounding_mode: v.rounding_mode,
    taxable_rounding_unit: v.taxable_rounding_unit == null ? null : Number(v.taxable_rounding_unit),
    income_tax_bands: v.income_tax_bands.map((b) => ({ ...b })), tax_abatements: v.tax_abatements.map((a) => ({ ...a })),
    family_reductions: v.family_reductions.map((f) => ({ ...f })), family_max_dependents: v.family_max_dependents,
    contributions: v.contributions.map(({ id: _id, ...c }) => ({ ...c })),
    source_kind: "version", source_version_id: v.id ?? null,
    source_snapshot: { kind: "version", version_id: v.id, captured_at: v.validated_at ?? undefined,
      definition: { country_code: v.country_code, currency_code: v.currency_code, effective_from: v.effective_from, reference: v.reference } },
  };
}

const num = (v: string): number | null => (v.trim() === "" ? null : Number(v.replace(",", ".")));
const txt = (v: number | null | undefined) => (v == null ? "" : String(v));

export function PayrollRuleVersionsPanel() {
  const { data: access } = useMyAccess();
  const permissions = access?.permissions ?? [];
  const canEdit = permissions.includes("hr.payroll_settings") && permissions.includes("hr.view_sensitive");
  const canValidate = permissions.includes("hr.payroll_rules_validate");
  const versions = usePayrollRuleVersions();
  const legacy = useHrPayrollSettings();
  const categories = (useHrMovementReferences(true).data ?? []).filter((r) => r.kind === "payroll_category");
  const save = useSavePayrollRuleVersion();
  const validate = useValidatePayrollRuleVersion();
  const archive = useArchivePayrollRuleVersion();
  const remove = useDeletePayrollRuleVersion();
  const [draft, setDraft] = useState<PayrollRuleVersion | null>(null);
  const [archiveReason, setArchiveReason] = useState<Record<string, string>>({});

  const rows = versions.data ?? [];
  const hasValidated = rows.some((v) => v.status === "validated");
  const set = <K extends keyof PayrollRuleVersion>(key: K, value: PayrollRuleVersion[K]) =>
    setDraft((d) => (d ? { ...d, [key]: value } : d));

  const fromLegacy = (): PayrollRuleVersion => {
    const s = legacy.data;
    const v = blankVersion();
    if (!s) return v;
    return {
      ...v, country_code: s.country_code?.trim() ?? "", currency_code: s.currency_code?.trim() ?? "",
      proration_method: s.proration_method === "thirty_days" ? "thirty_days" : "calendar_days", rounding_unit: 0.01,
      income_tax_bands: s.income_tax_bands?.length ? s.income_tax_bands.map((b) => ({ ...b })) : v.income_tax_bands,
      contributions: [{ ...blankContribution(0), code: "SOCIAL", label: tr("hr:payroll_rule_versions_panel.cotisations_sociales"),
        employee_rate_pct: Number(s.employee_contribution_pct ?? 0), employer_rate_pct: Number(s.employer_contribution_pct ?? 0),
        employee_ceiling: s.employee_contribution_cap, employer_ceiling: s.employer_contribution_cap }],
      source_kind: "legacy_settings", source_version_id: null,
      source_snapshot: { kind: "legacy_settings", definition: { reference: s.rules_reference,
        country_code: s.country_code, currency_code: s.currency_code } },
    };
  };

  return (
    <section aria-label={tr("hr:payroll_rule_versions_panel.versions_des_regles_de_paie")} className="rounded-lg border border-border bg-card p-4 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold">{tr("hr:payroll_rule_versions_panel.regles_legales_de_paie_versions_datees")}</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            {tr("hr:payroll_rule_versions_panel.chaque_version_pays_cotisations_par_orga")}
          </p>
        </div>
        {canEdit && !draft && <div className="flex gap-2 flex-wrap">
          {!hasValidated && legacy.data?.country_code && <Button size="sm" variant="outline" onClick={() => setDraft(fromLegacy())}>{tr("hr:payroll_rule_versions_panel.reprendre_les_regles_actuelles")}</Button>}
          <Button size="sm" onClick={() => setDraft(blankVersion())}>{tr("hr:payroll_rule_versions_panel.nouvelle_version")}</Button>
        </div>}
      </div>

      {!hasValidated && !versions.isLoading && <p className="rounded-md border border-warning/30 bg-warning/5 p-2 text-[11px] text-muted-foreground">
        {tr("hr:payroll_rule_versions_panel.aucune_version_validee_les_cycles_utilis")}
      </p>}
      {versions.isError && <div role="alert" className="flex items-center justify-between gap-2 rounded border border-destructive/30 p-2 text-xs text-destructive flex-wrap">
        <span>{tr("hr:payroll_rule_versions_panel.impossible_de_charger_les_versions")}{hrErrorMessage(versions.error) ? ` : ${hrErrorMessage(versions.error)}` : "."}</span>
        <Button size="sm" variant="outline" onClick={() => void versions.refetch()}>{tr("hr:payroll_rule_versions_panel.reessayer")}</Button>
      </div>}

      {draft && <VersionEditor draft={draft} set={set} categories={categories.map((c) => [c.code, c.label])}
        saving={save.isPending} onCancel={() => setDraft(null)}
        onSave={() => save.mutate(draft, { onSuccess: () => setDraft(null) })} />}

      {!versions.isLoading && !versions.isError && <div className="overflow-x-auto">
        <Table aria-label={tr("hr:payroll_rule_versions_panel.versions_des_regles_de_paie")} mobileColumns={[{ label: tr("hr:payroll_rule_versions_panel.date_d_effet"), kind: "primary" }, { label: tr("hr:payroll_rule_versions_panel.pays_devise") }, { label: tr("hr:payroll_rule_versions_panel.cotisations"), wide: true }, { label: tr("hr:payroll_rule_versions_panel.source") }, { label: tr("hr:payroll_rule_versions_panel.etat") }, { label: tr("hr:payroll_rule_versions_panel.actions"), kind: "actions" }]} className="w-full text-left text-xs md:min-w-[40rem]">
          <TableHeader><TableRow className="border-b text-muted-foreground"><TableHead className="h-auto p-2">{tr("hr:payroll_rule_versions_panel.date_d_effet")}</TableHead><TableHead className="h-auto p-2">{tr("hr:payroll_rule_versions_panel.pays_devise")}</TableHead><TableHead className="h-auto p-2">{tr("hr:payroll_rule_versions_panel.cotisations")}</TableHead><TableHead className="h-auto p-2">{tr("hr:payroll_rule_versions_panel.source")}</TableHead><TableHead className="h-auto p-2">{tr("hr:payroll_rule_versions_panel.etat")}</TableHead><TableHead className="h-auto p-2">{tr("hr:payroll_rule_versions_panel.actions")}</TableHead></TableRow></TableHeader>
          <TableBody>
            {rows.map((v) => <TableRow key={v.id} className="border-b border-border/60 align-top">
              <TableCell className="p-2 font-medium">{dateFr(v.effective_from)}</TableCell>
              <TableCell className="p-2">{v.country_code} · {v.currency_code}</TableCell>
              <TableCell className="p-2">{v.contributions.map((c) => `${c.code} ${Number(c.employee_rate_pct)} % / ${Number(c.employer_rate_pct)} %`).join(" · ") || tr("hr:payroll_rule_versions_panel.aucune")}</TableCell>
              <TableCell className="p-2 max-w-[260px]">{v.reference || "—"}{v.archive_reason ? <div className="text-muted-foreground">{tr("hr:payroll_rule_versions_panel.archivee")}{" "}{v.archive_reason}</div> : null}
                {v.status === "draft" && (v.issues ?? []).length > 0 && <ul className="mt-1 list-disc pl-4 text-destructive">{(v.issues ?? []).map((i) => <li key={i}>{i}</li>)}</ul>}</TableCell>
              <TableCell className="p-2"><Badge variant={STATUS[v.status ?? "draft"][1]}>{STATUS[v.status ?? "draft"][0]}</Badge></TableCell>
              <TableCell className="p-2"><div className="flex flex-wrap gap-1">
                {canEdit && v.status === "draft" && <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setDraft({ ...v })}>{tr("hr:payroll_rule_versions_panel.modifier")}</Button>}
                {canValidate && v.status === "draft" && <Button size="sm" className="h-7 text-xs" disabled={validate.isPending || (v.issues ?? []).length > 0} onClick={() => validate.mutate(v.id!)}>{tr("hr:payroll_rule_versions_panel.valider")}</Button>}
                {canEdit && v.status === "draft" && <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => remove.mutate(v.id!)}>{tr("hr:payroll_rule_versions_panel.supprimer")}</Button>}
                {canEdit && <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setDraft(copyOf(v))}>{tr("hr:payroll_rule_versions_panel.copier_en_nouvelle_version")}</Button>}
                {canValidate && v.status === "validated" && <span className="flex gap-1 flex-wrap">
                  <Input aria-label={tr("hr:payroll_rule_versions_panel.motif_d_archivage_effective_from", { effective_from: v.effective_from })} placeholder={tr("hr:payroll_rule_versions_panel.motif_d_archivage")} className="h-7 w-40 text-xs max-w-full"
                    value={archiveReason[v.id!] ?? ""} onChange={(e) => setArchiveReason((r) => ({ ...r, [v.id!]: e.target.value }))} />
                  <Button size="sm" variant="outline" className="h-7 text-xs" disabled={(archiveReason[v.id!] ?? "").trim().length < 3}
                    onClick={() => archive.mutate({ id: v.id!, reason: archiveReason[v.id!] })}>{tr("hr:payroll_rule_versions_panel.archiver")}</Button>
                </span>}
              </div></TableCell>
            </TableRow>)}
            {!rows.length && <TableRow><TableCell colSpan={6} className="p-4 text-center text-muted-foreground">{tr("hr:payroll_rule_versions_panel.aucune_version_de_regles_enregistree")}</TableCell></TableRow>}
          </TableBody>
        </Table>
      </div>}
      {!canValidate && <p className="text-[11px] text-muted-foreground">{tr("hr:payroll_rule_versions_panel.la_validation_demande_le_droit_valider")}</p>}
    </section>
  );
}

function VersionEditor({ draft, set, categories, saving, onSave, onCancel }: {
  draft: PayrollRuleVersion; categories: [string, string][]; saving: boolean;
  set: <K extends keyof PayrollRuleVersion>(key: K, value: PayrollRuleVersion[K]) => void;
  onSave: () => void; onCancel: () => void;
}) {
  const updateRow = <K extends "income_tax_bands" | "tax_abatements" | "family_reductions" | "contributions">(
    key: K, index: number, patch: Partial<PayrollRuleVersion[K][number]>) =>
    set(key, draft[key].map((row, i) => (i === index ? { ...row, ...patch } : row)) as PayrollRuleVersion[K]);
  const removeRow = <K extends "income_tax_bands" | "tax_abatements" | "family_reductions" | "contributions">(key: K, index: number) =>
    set(key, draft[key].filter((_, i) => i !== index) as PayrollRuleVersion[K]);
  const issues = payrollRuleDraftIssues(draft);

  return (
    <div className="space-y-4 rounded-md border border-primary/30 p-3">
      <h3 className="text-xs font-semibold">{draft.id ? tr("hr:payroll_rule_versions_panel.modifier_le_brouillon") : tr("hr:payroll_rule_versions_panel.nouvelle_version_brouillon")}</h3>
      {draft.source_kind && <div role="note" aria-label={tr("hr:payroll_rule_versions_panel.provenance_de_la_reprise")} className="rounded border border-border bg-muted/30 p-2 text-xs">
        <span className="font-medium">{draft.source_kind === "version" ? tr("hr:payroll_rule_versions_panel.version_source") : tr("hr:payroll_rule_versions_panel.regles_actuelles")}</span>
        {(draft.source_snapshot?.definition?.reference ?? draft.source_snapshot?.definition?.rules_reference) &&
          <span> · {String(draft.source_snapshot.definition.reference ?? draft.source_snapshot.definition.rules_reference)}</span>}
        {draft.source_snapshot?.definition?.country_code && <span> · {String(draft.source_snapshot.definition.country_code)}</span>}
        {draft.source_snapshot?.version_id && <span> · {String(draft.source_snapshot.version_id)}</span>}
      </div>}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <F label={tr("hr:payroll_rule_versions_panel.code_pays_iso_2")} value={draft.country_code} onChange={(v) => set("country_code", v.toUpperCase().slice(0, 2))} />
        <F label={tr("hr:payroll_rule_versions_panel.devise_iso_3")} value={draft.currency_code} onChange={(v) => set("currency_code", v.toUpperCase().slice(0, 3))} />
        <F label={tr("hr:payroll_rule_versions_panel.date_d_effet")} type="date" value={draft.effective_from} onChange={(v) => set("effective_from", v)} />
        <div className="space-y-1"><Label htmlFor="rv-proration" className="text-xs">{tr("hr:payroll_rule_versions_panel.prorata_des_entrees_sorties")}</Label>
          <select id="rv-proration" className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs" value={draft.proration_method}
            onChange={(e) => set("proration_method", e.target.value === "thirty_days" ? "thirty_days" : "calendar_days")}>
            <option value="calendar_days">{tr("hr:payroll_rule_versions_panel.jours_calendaires_du_mois")}</option><option value="thirty_days">{tr("hr:payroll_rule_versions_panel.mois_de_30_jours")}</option></select></div>
        <div className="space-y-1 sm:col-span-2 lg:col-span-4"><Label htmlFor="rv-reference" className="text-xs">{tr("hr:payroll_rule_versions_panel.source_officielle_texte_article_date_url")}</Label>
          <Input id="rv-reference" className="h-8 text-xs" value={draft.reference} onChange={(e) => set("reference", e.target.value)} /></div>
        <F label={tr("hr:payroll_rule_versions_panel.arrondi_des_montants_unite")} type="number" value={txt(draft.rounding_unit)} onChange={(v) => set("rounding_unit", num(v) ?? 0.01)} />
        <div className="space-y-1"><Label htmlFor="rv-rounding-mode" className="text-xs">{tr("hr:payroll_rule_versions_panel.sens_de_l_arrondi")}</Label>
          <select id="rv-rounding-mode" className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs" value={draft.rounding_mode}
            onChange={(e) => set("rounding_mode", e.target.value as PayrollRuleVersion["rounding_mode"])}>
            <option value="nearest">{tr("hr:payroll_rule_versions_panel.au_plus_proche")}</option><option value="down">{tr("hr:payroll_rule_versions_panel.inferieur")}</option><option value="up">{tr("hr:payroll_rule_versions_panel.superieur")}</option></select></div>
        <F label={tr("hr:payroll_rule_versions_panel.arrondi_de_la_base_imposable_unite")} type="number" value={txt(draft.taxable_rounding_unit)} onChange={(v) => set("taxable_rounding_unit", num(v))} />
      </div>

      <Block title={tr("hr:payroll_rule_versions_panel.cotisations_une_ligne_par_organisme_ou")} onAdd={() => set("contributions", [...draft.contributions, blankContribution(draft.contributions.length)])} addLabel={tr("hr:payroll_rule_versions_panel.add_contribution")}>
        {draft.contributions.map((c, i) => <div key={i} className="grid gap-2 rounded border p-2 sm:grid-cols-3 lg:grid-cols-6">
          <F label={tr("hr:payroll_rule_versions_panel.code_cotisation_v", { v: i + 1 })} value={c.code} onChange={(v) => updateRow("contributions", i, { code: v.toUpperCase() })} />
          <F label={tr("hr:payroll_rule_versions_panel.libelle")} value={c.label} onChange={(v) => updateRow("contributions", i, { label: v })} />
          <F label={tr("hr:payroll_rule_versions_panel.organisme")} value={c.organism ?? ""} onChange={(v) => updateRow("contributions", i, { organism: v || null })} />
          <F label={tr("hr:payroll_rule_versions_panel.taux_salarie")} type="number" value={txt(c.employee_rate_pct)} onChange={(v) => updateRow("contributions", i, { employee_rate_pct: num(v) ?? 0 })} />
          <F label={tr("hr:payroll_rule_versions_panel.taux_employeur")} type="number" value={txt(c.employer_rate_pct)} onChange={(v) => updateRow("contributions", i, { employer_rate_pct: num(v) ?? 0 })} />
          <F label={tr("hr:payroll_rule_versions_panel.plancher_de_base_facultatif")} type="number" value={txt(c.base_floor)} onChange={(v) => updateRow("contributions", i, { base_floor: num(v) })} />
          <F label={tr("hr:payroll_rule_versions_panel.plafond_part_salariale")} type="number" value={txt(c.employee_ceiling)} onChange={(v) => updateRow("contributions", i, { employee_ceiling: num(v) })} />
          <F label={tr("hr:payroll_rule_versions_panel.plafond_part_patronale")} type="number" value={txt(c.employer_ceiling)} onChange={(v) => updateRow("contributions", i, { employer_ceiling: num(v) })} />
          <F label={tr("hr:payroll_rule_versions_panel.compte_de_l_organisme_facultatif")} value={c.payable_account_code ?? ""} onChange={(v) => updateRow("contributions", i, { payable_account_code: v || null })} />
          <F label={tr("hr:payroll_rule_versions_panel.compte_de_charge_patronale_facultatif")} value={c.employer_account_code ?? ""} onChange={(v) => updateRow("contributions", i, { employer_account_code: v || null })} />
          <label className="flex items-center gap-2 pt-5 text-xs min-h-11"><input type="checkbox" checked={c.deductible_from_tax} onChange={(e) => updateRow("contributions", i, { deductible_from_tax: e.target.checked })} />{tr("hr:payroll_rule_versions_panel.deductible_de_la_base_imposable")}</label>
          <div className="pt-4"><Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => removeRow("contributions", i)}>{tr("hr:payroll_rule_versions_panel.retirer")}</Button></div>
        </div>)}
      </Block>

      <Block title={tr("hr:payroll_rule_versions_panel.bareme_progressif_de_l_impot_mensuel")} onAdd={() => set("income_tax_bands", [...draft.income_tax_bands, { up_to: null, rate_pct: 0 }])} addLabel={tr("hr:payroll_rule_versions_panel.add_bracket")}>
        {draft.income_tax_bands.map((b, i) => <div key={i} className="grid max-w-xl grid-cols-1 sm:grid-cols-[1fr_1fr_auto] items-end gap-2">
          <F label={tr("hr:payroll_rule_versions_panel.limite_superieure_v_vide_sans_limite", { v: i + 1 })} type="number" value={txt(b.up_to)} onChange={(v) => updateRow("income_tax_bands", i, { up_to: num(v) })} />
          <F label={tr("hr:payroll_rule_versions_panel.taux_marginal")} type="number" value={txt(b.rate_pct)} onChange={(v) => updateRow("income_tax_bands", i, { rate_pct: num(v) ?? 0 })} />
          <Button size="sm" variant="ghost" className="h-8 text-xs" onClick={() => removeRow("income_tax_bands", i)}>{tr("hr:payroll_rule_versions_panel.retirer")}</Button>
        </div>)}
      </Block>

      <Block title={tr("hr:payroll_rule_versions_panel.abattement_forfaitaire_par_categorie_de_")} onAdd={() => set("tax_abatements", [...draft.tax_abatements, { category: null, basis: "base_salary", rate_pct: 0, min_amount: null, max_amount: null }])} addLabel={tr("hr:payroll_rule_versions_panel.add_abatement")}>
        {draft.tax_abatements.map((a, i) => <div key={i} className="grid gap-2 sm:grid-cols-3 lg:grid-cols-6 items-end">
          <div className="space-y-1"><Label htmlFor={`rv-ab-cat-${i}`} className="text-xs">{tr("hr:payroll_rule_versions_panel.categorie")}{" "}{i + 1}</Label>
            <select id={`rv-ab-cat-${i}`} className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs" value={a.category ?? ""}
              onChange={(e) => updateRow("tax_abatements", i, { category: e.target.value || null })}>
              <option value="">{tr("hr:payroll_rule_versions_panel.toutes_les_autres_categories")}</option>{categories.map(([code, label]) => <option key={code} value={code}>{label}</option>)}</select></div>
          <div className="space-y-1"><Label htmlFor={`rv-ab-basis-${i}`} className="text-xs">{tr("hr:payroll_rule_versions_panel.base")}</Label>
            <select id={`rv-ab-basis-${i}`} className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs" value={a.basis}
              onChange={(e) => updateRow("tax_abatements", i, { basis: e.target.value === "taxable_gross" ? "taxable_gross" : "base_salary" })}>
              <option value="base_salary">{tr("hr:payroll_rule_versions_panel.salaire_de_base")}</option><option value="taxable_gross">{tr("hr:payroll_rule_versions_panel.brut_imposable")}</option></select></div>
          <F label={tr("hr:payroll_rule_versions_panel.taux")} type="number" value={txt(a.rate_pct)} onChange={(v) => updateRow("tax_abatements", i, { rate_pct: num(v) ?? 0 })} />
          <F label={tr("hr:payroll_rule_versions_panel.minimum")} type="number" value={txt(a.min_amount)} onChange={(v) => updateRow("tax_abatements", i, { min_amount: num(v) })} />
          <F label={tr("hr:payroll_rule_versions_panel.maximum")} type="number" value={txt(a.max_amount)} onChange={(v) => updateRow("tax_abatements", i, { max_amount: num(v) })} />
          <Button size="sm" variant="ghost" className="h-8 text-xs" onClick={() => removeRow("tax_abatements", i)}>{tr("hr:payroll_rule_versions_panel.retirer")}</Button>
        </div>)}
        {!categories.length && <p className="text-[11px] text-muted-foreground">{tr("hr:payroll_rule_versions_panel.les_categories_cadres_non_cadres_se")}</p>}
      </Block>

      <Block title={tr("hr:payroll_rule_versions_panel.reduction_d_impot_pour_charges_de")} onAdd={() => set("family_reductions", [...draft.family_reductions, { dependents: draft.family_reductions.length + 1, reduction_pct: 0 }])} addLabel={tr("hr:payroll_rule_versions_panel.add_step")}>
        <div className="max-w-xs"><F label={tr("hr:payroll_rule_versions_panel.nombre_maximal_de_charges_retenues_facul")} type="number" value={txt(draft.family_max_dependents)} onChange={(v) => set("family_max_dependents", num(v))} /></div>
        {draft.family_reductions.map((f, i) => <div key={i} className="grid max-w-xl grid-cols-1 sm:grid-cols-[1fr_1fr_auto] items-end gap-2">
          <F label={tr("hr:payroll_rule_versions_panel.a_partir_de_charges_v", { v: i + 1 })} type="number" value={txt(f.dependents)} onChange={(v) => updateRow("family_reductions", i, { dependents: num(v) ?? 1 })} />
          <F label={tr("hr:payroll_rule_versions_panel.reduction_de_l_impot")} type="number" value={txt(f.reduction_pct)} onChange={(v) => updateRow("family_reductions", i, { reduction_pct: num(v) ?? 0 })} />
          <Button size="sm" variant="ghost" className="h-8 text-xs" onClick={() => removeRow("family_reductions", i)}>{tr("hr:payroll_rule_versions_panel.retirer")}</Button>
        </div>)}
      </Block>

      {issues.length > 0 && <div role="status" aria-label={tr("hr:payroll_rule_versions_panel.a_completer_avant_l_enregistrement")} className="rounded border border-destructive/40 p-2 text-xs">
        <p className="font-medium">{tr("hr:payroll_rule_versions_panel.a_completer_avant_l_enregistrement_2")}</p>
        <ul className="mt-1 list-disc pl-4 text-destructive">{issues.map((issue) => <li key={issue}>{issue}</li>)}</ul></div>}
      <div className="flex gap-2 flex-wrap">
        <Button size="sm" disabled={saving || issues.length > 0} onClick={onSave}>{saving ? tr("hr:payroll_rule_versions_panel.enregistrement") : tr("hr:payroll_rule_versions_panel.enregistrer_le_brouillon")}</Button>
        <Button size="sm" variant="outline" onClick={onCancel}>{tr("hr:payroll_rule_versions_panel.annuler")}</Button>
      </div>
    </div>
  );
}

function Block({ title, children, onAdd, addLabel }: { title: string; children: React.ReactNode; onAdd: () => void; addLabel: string }) {
  return <div className="space-y-2">
    <div className="flex items-center justify-between flex-wrap"><h4 className="text-xs font-medium">{title}</h4>
      <Button type="button" size="sm" variant="outline" className="h-7 text-xs" onClick={onAdd}>{addLabel}</Button></div>
    {children}
  </div>;
}

function F({ label, value, onChange, type = "text" }: { label: string; value: string; onChange: (v: string) => void; type?: string }) {
  const designFieldId = useId();
  return <div className="space-y-1"><Label htmlFor={`${designFieldId}-0`} className="text-xs">{label}</Label>
    <Input id={`${designFieldId}-0`} aria-label={label} type={type} step={type === "number" ? "any" : undefined} value={value} onChange={(e) => onChange(e.target.value)} className="h-8 text-xs" /></div>;
}
