import { lazyValue } from "@/i18n/lazy-value";
import { Table, TableHeader, TableBody, TableHead, TableRow, TableCell } from "@/components/ui/table";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { useMyAccess } from "@/hooks/use-my-access";
import {
  tryPayrollFormula, useHrPayrollBases, useHrPayrollComponents, useHrPayrollSettings, useSaveHrPayrollBase,
  useSaveHrPayrollComponent, type HrPayrollBase, type HrPayrollComponent,
} from "@/hooks/use-hr-data";
import { hrErrorMessage } from "@/lib/hr-error-message";
import { dateFr } from "@/lib/document-pdf";
import { PayrollComponentHistoryDialog } from "@/components/PayrollComponentHistoryDialog";

import { tr } from "@/i18n";
import { formatNumber } from "@/lib/locale-format";
type Form = Omit<HrPayrollComponent, "id" | "tenant_id">;
type Method = Form["calculation_method"];
const blank: Form = {
  code: "", label: "", kind: "earning", calculation_method: "fixed", amount: 0, cap: null,
  effective_from: new Date().toISOString().slice(0, 10), effective_to: null,
  gl_account_code: null, printable: true, active: true, sort_order: 0,
  taxable: false, subject_employee_social: false, subject_employer_social: false, prorated: false,
  tax_exempt_pct: null, tax_exempt_cap: null,
  priority: 100, base_code: null, formula: null, scale: null, scale_mode: null,
};

const METHODS: [Method, string][] = lazyValue(() => [
  ["fixed", tr("hr:hr_payroll_components_card.montant_fixe")], ["percent_base", tr("hr:hr_payroll_components_card.d_une_base")], ["quantity_rate", tr("hr:hr_payroll_components_card.quantite_taux")],
  ["scale", tr("hr:hr_payroll_components_card.bareme_par_tranches")], ["formula", tr("hr:hr_payroll_components_card.formule")],
]);
const usesAmount = (m: Method) => m === "fixed" || m === "percent_base" || m === "quantity_rate";
const amountLabel = (m: Method) => (m === "percent_base" ? tr("hr:hr_payroll_components_card.taux_en_pourcentage") : m === "quantity_rate" ? tr("hr:hr_payroll_components_card.taux_unitaire_prix_d_une_unite") : tr("hr:hr_payroll_components_card.montant"));



export function HrPayrollComponentsCard() {
  const designFieldId = useId();
  const { data: access } = useMyAccess();
  const canEdit = (access?.permissions ?? []).includes("hr.manage_payroll_components");
  const { data = [], isLoading, isError, error, refetch } = useHrPayrollComponents();
  const { data: bases = [] } = useHrPayrollBases();
  const { data: payrollSettings } = useHrPayrollSettings();
  const currency = payrollSettings?.currency_code?.trim() || "";
  const save = useSaveHrPayrollComponent();
  const [form, setForm] = useState<Form>(blank);
  const [editing, setEditing] = useState<string | null>(null);
  const [historyOf, setHistoryOf] = useState<HrPayrollComponent | null>(null);
  const [trial, setTrial] = useState<string>("");
  const set = <K extends keyof Form>(key: K, value: Form[K]) => setForm((old) => ({ ...old, [key]: value }));
  const edit = (row: HrPayrollComponent) => {
    const { id, tenant_id: _tenant, ...values } = row;
    setEditing(id);
    setTrial("");
    setForm({ ...blank, ...values, prorated: values.prorated ?? false });
  };
  const method = form.calculation_method;
  const valid = !!form.code.trim() && !!form.label.trim() && !!form.effective_from
    && (!usesAmount(method) || (form.amount > 0 && (method !== "percent_base" || form.amount <= 100)))
    && (method !== "formula" || !!form.formula?.trim())
    && (method !== "scale" || (!!form.scale?.length && !!form.scale_mode));
  const submit = () => {
    if (!valid) return;
    // Les paramètres d'une autre méthode sont effacés ; l'exonération partielle ne vaut que pour un gain imposable.
    const exemptionApplies = form.kind === "earning" && form.taxable;
    const payload: Form = {
      ...form,
      amount: usesAmount(method) ? form.amount : 0,
      base_code: method === "percent_base" || method === "scale" ? form.base_code || null : null,
      formula: method === "formula" ? form.formula : null,
      scale: method === "scale" ? form.scale : null,
      scale_mode: method === "scale" ? form.scale_mode : null,
      prorated: method === "fixed" ? form.prorated : false,
      tax_exempt_pct: exemptionApplies ? form.tax_exempt_pct : null,
      tax_exempt_cap: exemptionApplies ? form.tax_exempt_cap : null,
    };
    save.mutate(editing ? { ...payload, id: editing } : payload, { onSuccess: () => { setForm(blank); setEditing(null); setTrial(""); } });
  };
  const runTrial = async () => {
    try {
      const value = await tryPayrollFormula(form.formula ?? "", { BASE: 100000, GROSS: 100000, QTY: 1, RATE: form.amount || 0,
        DAYS_PRESENT: 30, DAYS_TOTAL: 30, RATIO: 1, DEPENDENTS: 0, SENIORITY_MONTHS: 12 });
      setTrial(tr("hr:hr_payroll_components_card.resultat_avec_base_100_000_qty", { v: formatNumber(value) }));
    } catch (e) {
      setTrial(hrErrorMessage(e) || (e instanceof Error ? e.message : tr("hr:hr_payroll_components_card.formule_invalide")));
    }
  };
  const describe = (row: HrPayrollComponent) => {
    const base = row.base_code ? tr("hr:hr_payroll_components_card.base_base_code", { base_code: row.base_code }) : "salaire de base";
    switch (row.calculation_method) {
      case "percent_base": return `${row.amount}% de ${base}`;
      case "quantity_rate": return tr("hr:hr_payroll_components_card.quantite_v_currency", { v: formatNumber(row.amount), currency: currency });
      case "scale": return tr("hr:hr_payroll_components_card.bareme_v_sur_base", { v: row.scale_mode === "percent" ? "%" : "montant", base: base });
      case "formula": return tr("hr:hr_payroll_components_card.formule_formula", { formula: row.formula });
      default: return `${formatNumber(row.amount)} ${currency || tr("hr:hr_payroll_components_card.devise_a_configurer")}`;
    }
  };

  return <section aria-label={tr("hr:hr_payroll_components_card.rubriques_de_paie")} className="mt-4 space-y-4 rounded-lg border border-border bg-card p-4">
    <div>
      <h2 className="text-sm font-semibold">{tr("hr:hr_payroll_components_card.rubriques_et_elements_de_remuneration")}</h2>
      <p className="mt-1 text-xs text-muted-foreground">{tr("hr:hr_payroll_components_card.definissez_les_gains_retenues_et_charges")}</p>
    </div>
    {isError && <div role="alert" className="flex items-center justify-between rounded border border-destructive/30 p-3 text-xs text-destructive flex-wrap">
      <span>{tr("hr:hr_payroll_components_card.impossible_de_charger_les_rubriques")}{hrErrorMessage(error) ? ` : ${hrErrorMessage(error)}` : "."}</span>
      <Button size="sm" variant="outline" onClick={() => void refetch()}>{tr("hr:hr_payroll_components_card.reessayer")}</Button>
    </div>}
    {canEdit && <div className="grid gap-3 rounded-md border border-border p-3 sm:grid-cols-2 lg:grid-cols-4">
      <Field label={tr("hr:hr_payroll_components_card.code")} value={form.code} disabled={isError} onChange={(v) => set("code", v.toLowerCase().replace(/[^a-z0-9._-]/g, ""))} />
      <Field label={tr("hr:hr_payroll_components_card.libelle")} value={form.label} disabled={isError} onChange={(v) => set("label", v)} />
      <SelectField label={tr("hr:hr_payroll_components_card.nature")} value={form.kind} disabled={isError} onChange={(v) => set("kind", v as Form["kind"])} options={[["earning", tr("hr:hr_payroll_components_card.gain")], ["deduction", tr("hr:hr_payroll_components_card.retenue")], ["employer_charge", tr("hr:hr_payroll_components_card.charge_employeur")]]} />
      <SelectField label={tr("hr:hr_payroll_components_card.calcul")} value={method} disabled={isError} onChange={(v) => set("calculation_method", v as Method)} options={METHODS} />
      {usesAmount(method) && <Field label={amountLabel(method)} value={String(form.amount)} type="number" disabled={isError} onChange={(v) => set("amount", Number(v))} />}
      {(method === "percent_base" || method === "scale") && <SelectField label={tr("hr:hr_payroll_components_card.base_de_calcul")} value={form.base_code ?? ""} disabled={isError}
        onChange={(v) => set("base_code", v || null)} options={[["", tr("hr:hr_payroll_components_card.salaire_de_base")], ...bases.filter((b) => b.active).map((b) => [b.code, `${b.label} (${b.code})`] as [string, string])]} />}
      {/* HRP-UI-01 : la quantité n'est pas saisie sur la rubrique ; elle vient de la paie du mois. */}
      {method === "quantity_rate" && <p className="text-[11px] text-muted-foreground sm:col-span-2 lg:col-span-4">{tr("hr:hr_payroll_components_card.aide_quantite_taux")}</p>}
      <Field label={tr("hr:hr_payroll_components_card.ordre_de_calcul_1_en_premier")} value={String(form.priority ?? 100)} type="number" disabled={isError} onChange={(v) => set("priority", Number(v) || 100)} />
      <Field label={tr("hr:hr_payroll_components_card.plafond_facultatif")} value={form.cap == null ? "" : String(form.cap)} type="number" disabled={isError} onChange={(v) => set("cap", v ? Number(v) : null)} />
      <Field label={tr("hr:hr_payroll_components_card.date_d_effet")} value={form.effective_from} type="date" disabled={isError} onChange={(v) => set("effective_from", v)} />
      <Field label={tr("hr:hr_payroll_components_card.fin_d_effet_facultatif")} value={form.effective_to ?? ""} type="date" disabled={isError} onChange={(v) => set("effective_to", v || null)} />
      <Field label={tr("hr:hr_payroll_components_card.compte_comptable_facultatif")} value={form.gl_account_code ?? ""} disabled={isError} onChange={(v) => set("gl_account_code", v || null)} />
      <Field label={tr("hr:hr_payroll_components_card.ordre_d_affichage")} value={String(form.sort_order)} type="number" disabled={isError} onChange={(v) => set("sort_order", Number(v))} />

      {method === "formula" && <div className="space-y-1 sm:col-span-2 lg:col-span-4">
        <Label htmlFor="hr-component-formula" className="text-xs">{tr("hr:hr_payroll_components_card.formule")}</Label>
        <textarea id="hr-component-formula" value={form.formula ?? ""} disabled={isError} rows={2} maxLength={500}
          onChange={(e) => { set("formula", e.target.value); setTrial(""); }}
          className="w-full rounded-md border border-input bg-background px-2 py-1 font-mono text-xs" />
        <p className="text-[11px] text-muted-foreground">{tr("hr:hr_payroll_components_card.aide_formule")}</p>
        <div className="flex items-center gap-2 flex-wrap">
          <Button type="button" size="sm" variant="outline" className="h-7 text-xs" disabled={!form.formula?.trim()} onClick={() => void runTrial()}>{tr("hr:hr_payroll_components_card.tester_la_formule")}</Button>
          {trial && <span role="status" className="text-xs">{trial}</span>}
        </div>
      </div>}

      {method === "scale" && <div className="space-y-2 sm:col-span-2 lg:col-span-4">
        <div className="flex flex-wrap items-end gap-2">
          <SelectField label={tr("hr:hr_payroll_components_card.resultat_de_la_tranche")} value={form.scale_mode ?? ""} disabled={isError} onChange={(v) => set("scale_mode", (v || null) as Form["scale_mode"])}
            options={[["", tr("hr:hr_payroll_components_card.choisir")], ["amount", tr("hr:hr_payroll_components_card.montant")], ["percent", tr("hr:hr_payroll_components_card.pourcentage_de_la_base")]]} />
          <Button type="button" size="sm" variant="outline" className="h-8 text-xs" onClick={() => set("scale", [...(form.scale ?? []), { up_to: null, value: 0 }])}>{tr("hr:hr_payroll_components_card.ajouter_une_tranche")}</Button>
        </div>
        {(form.scale ?? []).map((row, i) => <div key={i} className="grid max-w-xl grid-cols-1 sm:grid-cols-[1fr_1fr_auto] items-end gap-2">
          <Field label={tr("hr:hr_payroll_components_card.jusqu_a_tranche_v_vide_au", { v: i + 1 })} type="number" value={row.up_to == null ? "" : String(row.up_to)}
            onChange={(v) => set("scale", (form.scale ?? []).map((r, j) => (j === i ? { ...r, up_to: v === "" ? null : Number(v) } : r)))} />
          <Field label={form.scale_mode === "percent" ? tr("hr:hr_payroll_components_card.taux") : tr("hr:hr_payroll_components_card.montant")} type="number" value={String(row.value)}
            onChange={(v) => set("scale", (form.scale ?? []).map((r, j) => (j === i ? { ...r, value: Number(v) || 0 } : r)))} />
          <Button type="button" size="sm" variant="ghost" className="h-8 text-xs" onClick={() => set("scale", (form.scale ?? []).filter((_, j) => j !== i))}>{tr("hr:hr_payroll_components_card.retirer")}</Button>
        </div>)}
      </div>}

      <div className="flex items-center gap-2 sm:pt-5"><Switch id={`${designFieldId}-0`} checked={form.printable} onCheckedChange={(v) => set("printable", v)} disabled={isError} /><Label htmlFor={`${designFieldId}-0`} className="text-xs">{tr("hr:hr_payroll_components_card.afficher_sur_bulletin")}</Label></div>
      <div className="flex items-center gap-2 sm:pt-5"><Switch id={`${designFieldId}-1`} checked={form.active} onCheckedChange={(v) => set("active", v)} disabled={isError} /><Label htmlFor={`${designFieldId}-1`} className="text-xs">{tr("hr:hr_payroll_components_card.actif")}</Label></div>
      <div className="flex items-center gap-2"><Switch id={`${designFieldId}-2`} checked={form.taxable} onCheckedChange={(v) => set("taxable", v)} disabled={isError} /><Label htmlFor={`${designFieldId}-2`} className="text-xs">{tr("hr:hr_payroll_components_card.inclus_dans_la_base_imposable")}</Label></div>
      <div className="flex items-center gap-2"><Switch id={`${designFieldId}-3`} checked={form.subject_employee_social} onCheckedChange={(v) => set("subject_employee_social", v)} disabled={isError} /><Label htmlFor={`${designFieldId}-3`} className="text-xs">{tr("hr:hr_payroll_components_card.soumis_a_cotisation_salariale")}</Label></div>
      <div className="flex items-center gap-2"><Switch id={`${designFieldId}-4`} checked={form.subject_employer_social} onCheckedChange={(v) => set("subject_employer_social", v)} disabled={isError} /><Label htmlFor={`${designFieldId}-4`} className="text-xs">{tr("hr:hr_payroll_components_card.soumis_a_cotisation_employeur")}</Label></div>
      {form.kind === "earning" && form.taxable && <>
        <Field label={tr("hr:hr_payroll_components_card.exoneration_du_salaire_de_base_facultati")} value={form.tax_exempt_pct == null ? "" : String(form.tax_exempt_pct)} type="number" disabled={isError} onChange={(v) => set("tax_exempt_pct", v ? Number(v) : null)} />
        <Field label={tr("hr:hr_payroll_components_card.exoneration_plafond_facultatif")} value={form.tax_exempt_cap == null ? "" : String(form.tax_exempt_cap)} type="number" disabled={isError} onChange={(v) => set("tax_exempt_cap", v ? Number(v) : null)} />
      </>}
      {method === "fixed" && <div className="flex items-center gap-2"><Switch id={`${designFieldId}-5`} aria-label={tr("hr:hr_payroll_components_card.proratiser_selon_les_jours_de_presence")} checked={!!form.prorated} onCheckedChange={(v) => set("prorated", v)} disabled={isError} /><Label htmlFor={`${designFieldId}-5`} className="text-xs">{tr("hr:hr_payroll_components_card.proratiser_selon_les_jours_de_presence")}</Label></div>}
      <div className="flex gap-2 sm:col-span-2 lg:col-span-4 flex-wrap">
        <Button size="sm" disabled={isError || save.isPending || !valid} onClick={submit}>{editing ? tr("hr:hr_payroll_components_card.enregistrer") : tr("hr:hr_payroll_components_card.ajouter_la_rubrique")}</Button>
        {editing && <Button size="sm" variant="outline" onClick={() => { setEditing(null); setForm(blank); setTrial(""); }}>{tr("hr:hr_payroll_components_card.annuler")}</Button>}
      </div>
    </div>}
    {isLoading ? <p className="text-xs text-muted-foreground">{tr("hr:hr_payroll_components_card.chargement")}</p> : !isError && <div className="overflow-x-auto">
      <Table aria-label={tr("hr:hr_payroll_components_card.rubriques_de_paie")} mobileColumns={[{ label: tr("hr:hr_payroll_components_card.ordre") }, { label: tr("hr:hr_payroll_components_card.code_libelle"), kind: "primary" }, { label: tr("hr:hr_payroll_components_card.nature") }, { label: tr("hr:hr_payroll_components_card.calcul"), wide: true }, { label: tr("hr:hr_payroll_components_card.dates_d_effet") }, { label: tr("hr:hr_payroll_components_card.statut") }, { label: tr("hr:hr_payroll_components_card.action"), kind: "actions" }]} className="w-full text-left text-xs md:min-w-[40rem]"><TableHeader><TableRow className="border-b text-muted-foreground"><TableHead className="h-auto p-2">{tr("hr:hr_payroll_components_card.ordre")}</TableHead><TableHead className="h-auto p-2">{tr("hr:hr_payroll_components_card.code_libelle")}</TableHead><TableHead className="h-auto p-2">{tr("hr:hr_payroll_components_card.nature")}</TableHead><TableHead className="h-auto p-2">{tr("hr:hr_payroll_components_card.calcul")}</TableHead><TableHead className="h-auto p-2">{tr("hr:hr_payroll_components_card.dates_d_effet")}</TableHead><TableHead className="h-auto p-2">{tr("hr:hr_payroll_components_card.statut")}</TableHead><TableHead className="h-auto p-2">{tr("hr:hr_payroll_components_card.action")}</TableHead></TableRow></TableHeader>
        <TableBody>{[...data].sort((a, b) => (a.priority ?? 100) - (b.priority ?? 100) || a.code.localeCompare(b.code)).map((row) => <TableRow key={row.id} className="border-b border-border/60"><TableCell className="p-2">{row.priority ?? 100}</TableCell><TableCell className="p-2"><strong>{row.code}</strong><div>{row.label}</div></TableCell><TableCell className="p-2">{row.kind === "earning" ? tr("hr:hr_payroll_components_card.gain") : row.kind === "deduction" ? tr("hr:hr_payroll_components_card.retenue") : tr("hr:hr_payroll_components_card.charge_employeur")}<div className="text-[10px] text-muted-foreground">{[row.taxable && tr("hr:hr_payroll_components_card.imposable"), row.subject_employee_social && tr("hr:hr_payroll_components_card.cotisation_salariale"), row.subject_employer_social && tr("hr:hr_payroll_components_card.cotisation_employeur")].filter(Boolean).join(" · ") || tr("hr:hr_payroll_components_card.aucune_assiette")}</div></TableCell><TableCell className="p-2 max-w-[320px] break-words">{describe(row)}{row.cap == null ? "" : tr("hr:hr_payroll_components_card.plafond_v_currency", { v: formatNumber(row.cap), currency: currency })}{row.prorated ? tr("hr:hr_payroll_components_card.proratise") : ""}</TableCell><TableCell className="p-2">{dateFr(row.effective_from)}{row.effective_to ? ` → ${dateFr(row.effective_to)}` : tr("hr:hr_payroll_components_card.sans_fin")}</TableCell><TableCell className="p-2"><Badge variant={row.active ? "default" : "outline"}>{row.active ? tr("hr:hr_payroll_components_card.active") : tr("hr:hr_payroll_components_card.inactive")}</Badge></TableCell><TableCell className="p-2"><div className="flex flex-wrap gap-1">{canEdit && <Button size="sm" variant="outline" onClick={() => edit(row)}>{tr("hr:hr_payroll_components_card.modifier")}</Button>}<Button size="sm" variant="ghost" aria-label={tr("hr:hr_payroll_components_card.historique_de_la_rubrique_code", { code: row.code })} onClick={() => setHistoryOf(row)}>{tr("hr:hr_payroll_components_card.historique")}</Button></div></TableCell></TableRow>)}
          {!data.length && <TableRow><TableCell colSpan={canEdit ? 7 : 6} className="p-4 text-center text-muted-foreground">{tr("hr:hr_payroll_components_card.aucune_rubrique_configuree_pour_cette_so")}</TableCell></TableRow>}
        </TableBody></Table>
    </div>}
    {!canEdit && <p className="text-[11px] text-muted-foreground">{tr("hr:hr_payroll_components_card.lecture_seule_le_droit_configurer_les")}</p>}
    {!isError && <PayrollBasesSection canEdit={canEdit} components={data} bases={bases} />}
    <PayrollComponentHistoryDialog component={historyOf} onClose={() => setHistoryOf(null)} />
  </section>;
}

function PayrollBasesSection({ canEdit, components, bases }: { canEdit: boolean; components: HrPayrollComponent[]; bases: HrPayrollBase[] }) {
  const save = useSaveHrPayrollBase();
  const empty: HrPayrollBase = { code: "", label: "", include_base_salary: true, component_codes: [], active: true };
  const [form, setForm] = useState<HrPayrollBase>(empty);
  const toggle = (code: string) => setForm((f) => ({ ...f, component_codes: f.component_codes.includes(code)
    ? f.component_codes.filter((c) => c !== code) : [...f.component_codes, code] }));
  return <div className="space-y-2 border-t border-border pt-4">
    <h3 className="text-xs font-semibold">{tr("hr:hr_payroll_components_card.bases_de_calcul")}</h3>
    <p className="text-[11px] text-muted-foreground">{tr("hr:hr_payroll_components_card.une_base_additionne_le_salaire_de")}</p>
    <Table aria-label={tr("hr:hr_payroll_components_card.modeles_de_paie")} mobileColumns={[{ label: tr("hr:hr_payroll_components_card.code") }, { label: tr("hr:hr_payroll_components_card.libelle"), kind: "primary" }, { label: tr("hr:hr_payroll_components_card.composition"), wide: true }, { label: tr("hr:hr_payroll_components_card.action"), kind: "actions" }]} className="w-full text-left text-xs md:min-w-[28rem]"><TableHeader><TableRow className="border-b text-muted-foreground"><TableHead className="h-auto p-2">{tr("hr:hr_payroll_components_card.code")}</TableHead><TableHead className="h-auto p-2">{tr("hr:hr_payroll_components_card.libelle")}</TableHead><TableHead className="h-auto p-2">{tr("hr:hr_payroll_components_card.composition")}</TableHead>{canEdit && <TableHead className="h-auto p-2">{tr("hr:hr_payroll_components_card.action")}</TableHead>}</TableRow></TableHeader>
      <TableBody>{bases.map((b) => <TableRow key={b.id ?? b.code} className="border-b border-border/60"><TableCell className="p-2 font-mono">{b.code}</TableCell><TableCell className="p-2">{b.label}{b.active ? "" : ` (${tr("hr:hr_payroll_components_card.inactive")})`}</TableCell>
        <TableCell className="p-2">{[b.include_base_salary && tr("hr:hr_payroll_components_card.salaire_de_base"), ...b.component_codes].filter(Boolean).join(" + ") || "—"}</TableCell>
        {canEdit && <TableCell className="p-2"><Button size="sm" variant="outline" onClick={() => setForm({ ...b })}>{tr("hr:hr_payroll_components_card.modifier")}</Button></TableCell>}</TableRow>)}
        {!bases.length && <TableRow><TableCell colSpan={canEdit ? 4 : 3} className="p-3 text-center text-muted-foreground">{tr("hr:hr_payroll_components_card.aucune_base_definie")}</TableCell></TableRow>}
      </TableBody></Table>
    {canEdit && <div className="grid gap-2 rounded-md border border-border p-3 sm:grid-cols-3">
      <Field label={tr("hr:hr_payroll_components_card.code_de_la_base")} value={form.code} onChange={(v) => setForm((f) => ({ ...f, code: v.toLowerCase().replace(/[^a-z0-9._-]/g, "") }))} />
      <Field label={tr("hr:hr_payroll_components_card.libelle_de_la_base")} value={form.label} onChange={(v) => setForm((f) => ({ ...f, label: v }))} />
      <label className="flex items-center gap-2 pt-5 text-xs min-h-11"><input type="checkbox" checked={form.include_base_salary} onChange={(e) => setForm((f) => ({ ...f, include_base_salary: e.target.checked }))} />{tr("hr:hr_payroll_components_card.inclure_le_salaire_de_base")}</label>
      <div className="flex flex-wrap gap-3 sm:col-span-3">{components.map((c) => <label key={c.id} className="flex items-center gap-1 text-xs min-h-11">
        <input type="checkbox" checked={form.component_codes.includes(c.code)} onChange={() => toggle(c.code)} />{c.code}</label>)}</div>
      <div className="flex gap-2 sm:col-span-3 flex-wrap">
        <Button size="sm" disabled={save.isPending || !form.code || !form.label.trim()} onClick={() => save.mutate(form, { onSuccess: () => setForm(empty) })}>{form.id ? tr("hr:hr_payroll_components_card.enregistrer_la_base") : tr("hr:hr_payroll_components_card.ajouter_la_base")}</Button>
        {form.id && <Button size="sm" variant="outline" onClick={() => setForm(empty)}>{tr("hr:hr_payroll_components_card.annuler")}</Button>}
      </div>
    </div>}
  </div>;
}

function Field({ label, value, onChange, type = "text", disabled = false }: { label: string; value: string; onChange: (v: string) => void; type?: string; disabled?: boolean }) {
  const designFieldId1 = useId();
  return <div className="space-y-1"><Label htmlFor={`${designFieldId1}-6`} className="text-xs">{label}</Label><Input id={`${designFieldId1}-6`} aria-label={label} type={type} value={value} disabled={disabled} step={type === "number" ? "0.01" : undefined} onChange={(event) => onChange(event.target.value)} className="h-8 text-xs" /></div>;
}

function SelectField({ label, value, onChange, options, disabled = false }: { label: string; value: string; onChange: (v: string) => void; options: [string, string][]; disabled?: boolean }) {
  const designFieldId2 = useId();
  return <div className="space-y-1"><Label htmlFor={`${designFieldId2}-7`} className="text-xs">{label}</Label><select id={`${designFieldId2}-7`} aria-label={label} value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)} className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs">{options.map(([key, text]) => <option key={key} value={key}>{text}</option>)}</select></div>;
}
