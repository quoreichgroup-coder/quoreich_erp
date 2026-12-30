import type { DocumentPdf } from "@/lib/document-pdf";
import { dateFr } from "@/lib/document-pdf";
import { formatNumber } from "@/lib/locale-format";

import { tr } from "@/i18n";
/** MVP-15 (V326) : paramétrage et soldes de tout compte, tels que renvoyés par la base. */
export type HrExitBand = { from_years: number; to_years: number | null; rate_pct: number };
export type HrExitLeaveMethod = "daily_rate" | "best_of_tenth";
/** V335 : années retenues dans le barème (prorata = comportement de V326). */
export type HrExitYearCounting = "prorata" | "completed_months" | "completed_years";
export type HrExitSettings = {
  leave_component_id: string | null;
  leave_daily_divisor: number | null;
  leave_type_ids: string[];
  leave_method: HrExitLeaveMethod;
  leave_tenth_months: number | null;
  severance_component_id: string | null;
  severance_base_months: number | null;
  severance_bands: HrExitBand[];
  severance_reason_codes: string[];
  severance_min_years: number | null;
  severance_year_counting: HrExitYearCounting;
  rules_reference: string | null;
  rules_effective_from: string | null;
  updated_by?: string | null;
  updated_at?: string | null;
  validated_by?: string | null;
  validated_at?: string | null;
};
export const EMPTY_EXIT_SETTINGS: HrExitSettings = {
  leave_component_id: null, leave_daily_divisor: null, leave_type_ids: [], leave_method: "daily_rate", leave_tenth_months: null,
  severance_component_id: null, severance_base_months: null, severance_bands: [], severance_reason_codes: [],
  severance_min_years: null, severance_year_counting: "prorata",
  rules_reference: null, rules_effective_from: null,
};
export type HrExitBandDetail = HrExitBand & { years: number; amount: number };
export type HrExitIssue = { code: string; blocking: boolean; message: string };
export type HrExitLeave = { type_id: string; code: string; label: string; days: number; balance: number };
export type HrExitPreview = {
  employee_id: string; run_id: string; period: string; run_status: string;
  matricule: string | null; employee_name: string; hire_date: string | null; exit_date: string | null; job_title: string | null;
  base_salary: number | null; currency: string | null; daily_divisor: number | null; daily_rate: number | null;
  exit_reason_code: string | null;
  leave: HrExitLeave[]; leave_days: number; leave_amount: number;
  leave_method: HrExitLeaveMethod | null; leave_method_used: "daily_rate" | "tenth" | null;
  leave_daily_amount: number | null; leave_tenth_amount: number | null;
  severance_due: boolean; severance_base: number | null; severance_years: number | null;
  severance_seniority?: number | null; severance_year_counting?: HrExitYearCounting; severance_min_years?: number | null;
  severance_detail: HrExitBandDetail[]; severance_amount: number;
  rules_reference: string | null; rules_validated_by: string | null;
  leave_component_id: string | null; severance_component_id: string | null;
  existing_settlement_id: string | null; issues: HrExitIssue[];
};
export type HrExitSettlement = {
  id: string; employee_id: string; matricule: string | null; employee_name: string;
  hire_date: string | null; job_title: string | null;
  run_id: string; period: string; run_status: string; pay_date: string | null;
  exit_date: string; base_salary: number; currency: string | null;
  daily_divisor: number | null; daily_rate: number | null; leave_days: number; leave_detail: HrExitLeave[];
  leave_amount: number; severance_amount: number;
  exit_reason_code: string | null; leave_method_used: "daily_rate" | "tenth" | null;
  leave_daily_amount: number | null; leave_tenth_amount: number | null;
  severance_base: number | null; severance_years: number | null; severance_detail: HrExitBandDetail[];
  severance_computed: number; severance_overridden: boolean; rules_reference: string | null;
  leave_variable_status: string | null; severance_variable_status: string | null;
  reason: string; status: "prepared" | "cancelled"; prepared_at: string; cancelled_at: string | null; cancel_reason: string | null;
};

/** L'aperçu peut-il être préparé ? Le serveur refait le même contrôle. */
export function blockingIssue(preview: HrExitPreview | null | undefined): string | null {
  if (!preview) return null;
  return preview.issues.find((issue) => issue.blocking)?.message ?? null;
}

/** Montant saisi (virgule ou point) ; null si invalide, 0 si vide. */
export function parseAmount(text: string): number | null {
  const cleaned = text.replace(/[\s\u00a0\u202f]/g, "").replace(",", ".");
  if (cleaned === "") return 0;
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  return Number(cleaned);
}

/**
 * Barème d'ancienneté : tranches contiguës depuis 0 an, taux 0 à 1000 % de l'assiette par année,
 * seule la dernière sans fin. Même règle que la base ; null = valide.
 */
export function bandsIssue(bands: HrExitBand[]): string | null {
  let previous: number | null = 0;
  for (let i = 0; i < bands.length; i += 1) {
    const b = bands[i];
    const last = i === bands.length - 1;
    if (previous == null || b.from_years !== previous) return tr("hr:hr_exit.tranche_v_elle_doit_commencer_a", { v: i + 1, v2: previous ?? tr("hr:hr_exit.end_of_previous_band") });
    if (!Number.isFinite(b.rate_pct) || b.rate_pct < 0 || b.rate_pct > 1000) return tr("hr:hr_exit.tranche_v_taux_entre_0_et", { v: i + 1 });
    if (b.to_years == null && !last) return tr("hr:hr_exit.tranche_v_seule_la_derniere_tranche", { v: i + 1 });
    if (b.to_years != null && b.to_years <= b.from_years) return tr("hr:hr_exit.tranche_v_la_fin_doit_depasser", { v: i + 1 });
    previous = b.to_years;
  }
  return null;
}

/** Ce qui manque pour enregistrer ; null = complet. Le serveur refait les mêmes contrôles. */
export function settingsIssue(s: HrExitSettings): string | null {
  const leave = !!s.leave_component_id;
  if (leave !== (s.leave_daily_divisor != null)) return tr("hr:hr_exit.indemnite_de_conges_choisir_la_rubrique");
  if (s.leave_daily_divisor != null && !(s.leave_daily_divisor > 0 && s.leave_daily_divisor <= 31)) return tr("hr:hr_exit.nombre_de_jours_du_mois_entre");
  if (leave && s.leave_type_ids.length === 0) return tr("hr:hr_exit.choisir_au_moins_un_type_de");
  if (s.leave_method === "best_of_tenth" && (!leave || s.leave_tenth_months == null || s.leave_tenth_months < 1 || s.leave_tenth_months > 24))
    return tr("hr:hr_exit.methode_du_dixieme_indiquer_la_periode");
  const band = bandsIssue(s.severance_bands);
  if (band) return band;
  const minYears = s.severance_min_years;
  if (minYears != null && !(Number.isFinite(minYears) && minYears > 0 && minYears <= 50 && Math.round(minYears * 100) === minYears * 100))
    return tr("hr:hr_exit.anciennete_minimale_invalide");
  if (s.severance_bands.length === 0 && (minYears != null || (s.severance_year_counting ?? "prorata") !== "prorata"))
    return tr("hr:hr_exit.seuil_et_decompte_sans_bareme");
  if (s.severance_bands.length > 0 && (!s.severance_component_id || s.severance_base_months == null || s.severance_base_months < 1 || s.severance_base_months > 36))
    return tr("hr:hr_exit.indemnite_de_depart_calculee_choisir_sa");
  if ((leave || s.severance_bands.length > 0) && ((s.rules_reference ?? "").trim().length < 3 || !s.rules_effective_from))
    return tr("hr:hr_exit.indiquer_le_texte_de_reference_loi");
  return null;
}

export function settlementTotal(s: Pick<HrExitSettlement, "leave_amount" | "severance_amount">): number {
  return Math.round((Number(s.leave_amount) + Number(s.severance_amount)) * 100) / 100;
}

/** Une pièce ne vaut que si la paie qui la porte est comptabilisée et ses variables approuvées. */
export function settlementState(s: HrExitSettlement): { label: string; final: boolean } {
  if (s.status === "cancelled") return { label: tr("hr:hr_exit.annule"), final: false };
  if (s.run_status === "posted") return { label: tr("hr:hr_exit.paye_dans_la_paie_comptabilisee"), final: true };
  if (s.run_status === "reversed") return { label: tr("hr:hr_exit.paie_contrepassee"), final: false };
  const statuses = [s.leave_variable_status, s.severance_variable_status].filter(Boolean);
  if (statuses.includes("rejected")) return { label: tr("hr:hr_exit.variable_rejetee"), final: false };
  if (statuses.length && statuses.every((v) => v === "approved")) return { label: tr("hr:hr_exit.approuve_paie_a_finaliser"), final: false };
  return { label: tr("hr:hr_exit.en_attente_d_approbation"), final: false };
}

const money = (amount: number, currency: string | null) =>
  `${formatNumber(Number(amount), { minimumFractionDigits: 0, maximumFractionDigits: 2 })} ${currency ?? ""}`.trim();
const days = (n: number) => tr("hr:hr_exit.days_short", { n: formatNumber(Number(n), { maximumFractionDigits: 3 }) });

/** Reçu pour solde de tout compte : rubriques de sortie de la dernière paie, signé par les deux parties. */
export function settlementDocument(s: HrExitSettlement): Omit<DocumentPdf, "company"> {
  const state = settlementState(s);
  const tenth = s.leave_method_used === "tenth";
  // Méthode du dixième : un seul montant global, la ventilation par type au taux journalier serait fausse.
  const rows: string[][] = tenth
    ? (Number(s.leave_amount) > 0 ? [[tr("hr:hr_exit.indemnite_de_conges_non_pris_regle"), days(s.leave_days), "", money(s.leave_amount, s.currency)]] : [])
    : s.leave_detail.filter((l) => Number(l.days) > 0).map((l) => [
      tr("hr:hr_exit.indemnite_de_conges_non_pris_label", { label: l.label }), days(l.days),
      s.daily_rate == null ? "" : money(s.daily_rate, s.currency),
      money(Math.round(Number(l.days) * Number(s.daily_rate ?? 0) * 100) / 100, s.currency),
    ]);
  if (Number(s.severance_amount) > 0) {
    if (s.severance_overridden || !s.severance_detail?.length) {
      rows.push([s.severance_overridden ? tr("hr:hr_exit.indemnite_de_depart_montant_arrete_diffe") : tr("hr:hr_exit.indemnite_de_depart"), "", "", money(s.severance_amount, s.currency)]);
    } else {
      for (const b of s.severance_detail) rows.push([
        tr("hr:hr_exit.indemnite_de_depart_anciennete_from_year", { from_years: b.from_years, v: b.to_years ?? "+", v2: formatNumber(Number(b.rate_pct)) }),
        tr("hr:hr_exit.years_short", { n: formatNumber(Number(b.years), { maximumFractionDigits: 2 }) }), "", money(b.amount, s.currency)]);
    }
  }
  return {
    title: tr("hr:hr_exit.recu_pour_solde_de_tout_compte"),
    fileName: `solde-tout-compte-${s.matricule ?? s.employee_id}`,
    subtitle: tr("hr:hr_exit.derniere_paie_period", { period: s.period }),
    issuerTaxDetails: false,
    draft: !state.final,
    currency: s.currency,
    amountInWords: true,
    bankDetails: false,
    header: [[tr("hr:hr_exit.salarie"), s.employee_name], [tr("hr:hr_exit.matricule"), s.matricule || tr("hr:hr_exit.non_renseigne")],
      [tr("hr:hr_exit.emploi"), s.job_title || tr("hr:hr_exit.non_renseigne")],
      [tr("hr:hr_exit.date_d_entree"), s.hire_date ? dateFr(s.hire_date) : tr("hr:hr_exit.non_renseignee")], [tr("hr:hr_exit.fin_d_emploi"), dateFr(s.exit_date)],
      [tr("hr:hr_exit.salaire_de_base"), money(s.base_salary, s.currency)],
      [tr("hr:hr_exit.jours_par_mois_retenus"), s.daily_divisor == null ? tr("hr:hr_exit.non_parametre") : String(s.daily_divisor)],
      [tr("hr:hr_exit.assiette_de_l_indemnite_de_depart"), s.severance_base == null ? tr("hr:hr_exit.non_calculee") : money(s.severance_base, s.currency)],
      [tr("hr:hr_exit.regles_appliquees"), s.rules_reference || tr("hr:hr_exit.manual_entry")],
      [tr("hr:hr_exit.etat"), state.label]],
    columns: [{ label: tr("hr:hr_exit.element") }, { label: tr("hr:hr_exit.quantite"), align: "right" }, { label: tenth ? "" : tr("hr:hr_exit.taux_journalier"), align: "right" }, { label: tr("hr:hr_exit.montant"), align: "right" }],
    rows,
    footer: [[tr("hr:hr_exit.indemnite_de_conges_non_pris"), money(s.leave_amount, s.currency)], [tr("hr:hr_exit.indemnite_de_depart"), money(s.severance_amount, s.currency)],
      [tr("hr:hr_exit.total_des_elements_de_sortie"), money(settlementTotal(s), s.currency), true]],
    notes: tr("hr:hr_exit.ces_elements_s_ajoutent_au_salaire", { period: s.period, reason: s.reason })
      + tr("hr:hr_exit.calcul_selon_les_parametres_de_la"),
    signatures: [tr("hr:hr_exit.l_employeur"), tr("hr:hr_exit.le_salarie_lu_et_approuve_pour")],
  };
}

/** Certificat de travail : dates d'entrée et de sortie, emploi occupé. Aucun montant. */
export function workCertificateDocument(s: HrExitSettlement, companyName: string): Omit<DocumentPdf, "company"> {
  return {
    title: tr("hr:hr_exit.certificat_de_travail"),
    fileName: `certificat-travail-${s.matricule ?? s.employee_id}`,
    issuerTaxDetails: false,
    bankDetails: false,
    amountInWords: false,
    draft: s.status !== "prepared",
    header: [[tr("hr:hr_exit.salarie"), s.employee_name], [tr("hr:hr_exit.matricule"), s.matricule || tr("hr:hr_exit.non_renseigne")],
      [tr("hr:hr_exit.emploi_occupe"), s.job_title || tr("hr:hr_exit.non_renseigne")],
      [tr("hr:hr_exit.date_d_entree"), s.hire_date ? dateFr(s.hire_date) : tr("hr:hr_exit.non_renseignee")], [tr("hr:hr_exit.date_de_sortie"), dateFr(s.exit_date)]],
    columns: [{ label: tr("hr:hr_exit.attestation") }],
    rows: [[tr("hr:hr_exit.v_certifie_avoir_employe_employee_name", { v: companyName || tr("hr:hr_exit.the_company"), employee_name: s.employee_name, v2: s.hire_date ? dateFr(s.hire_date) : tr("hr:hr_exit.hire_date_missing") })
      + tr("hr:hr_exit.employed_until", { date: dateFr(s.exit_date), role: s.job_title ? tr("hr:hr_exit.en_qualite_de_job_title", { job_title: s.job_title }) : "" })],
      [tr("hr:hr_exit.ce_certificat_est_delivre_a_l")]],
    footer: [],
    signatures: [tr("hr:hr_exit.l_employeur_nom_qualite_cachet")],
  };
}
