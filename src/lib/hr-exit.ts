import type { DocumentPdf } from "@/lib/document-pdf";
import { dateFr } from "@/lib/document-pdf";
import { formatNumber } from "@/lib/locale-format";

/** MVP-15 (V326) : paramétrage et soldes de tout compte, tels que renvoyés par la base. */
export type HrExitBand = { from_years: number; to_years: number | null; rate_pct: number };
export type HrExitLeaveMethod = "daily_rate" | "best_of_tenth";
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
    if (previous == null || b.from_years !== previous) return `Tranche ${i + 1} : elle doit commencer à ${previous ?? "la fin de la précédente"} an(s).`;
    if (!Number.isFinite(b.rate_pct) || b.rate_pct < 0 || b.rate_pct > 1000) return `Tranche ${i + 1} : taux entre 0 et 1000 %.`;
    if (b.to_years == null && !last) return `Tranche ${i + 1} : seule la dernière tranche peut rester sans fin.`;
    if (b.to_years != null && b.to_years <= b.from_years) return `Tranche ${i + 1} : la fin doit dépasser le début.`;
    previous = b.to_years;
  }
  return null;
}

/** Ce qui manque pour enregistrer ; null = complet. Le serveur refait les mêmes contrôles. */
export function settingsIssue(s: HrExitSettings): string | null {
  const leave = !!s.leave_component_id;
  if (leave !== (s.leave_daily_divisor != null)) return "Indemnité de congés : choisir la rubrique ET le nombre de jours du mois.";
  if (s.leave_daily_divisor != null && !(s.leave_daily_divisor > 0 && s.leave_daily_divisor <= 31)) return "Nombre de jours du mois entre 0 et 31.";
  if (leave && s.leave_type_ids.length === 0) return "Choisir au moins un type de congé payé à la sortie.";
  if (s.leave_method === "best_of_tenth" && (!leave || s.leave_tenth_months == null || s.leave_tenth_months < 1 || s.leave_tenth_months > 24))
    return "Méthode du dixième : indiquer la période de référence (1 à 24 mois).";
  const band = bandsIssue(s.severance_bands);
  if (band) return band;
  if (s.severance_bands.length > 0 && (!s.severance_component_id || s.severance_base_months == null || s.severance_base_months < 1 || s.severance_base_months > 36))
    return "Indemnité de départ calculée : choisir sa rubrique et le nombre de mois de l'assiette (1 à 36).";
  if ((leave || s.severance_bands.length > 0) && ((s.rules_reference ?? "").trim().length < 3 || !s.rules_effective_from))
    return "Indiquer le texte de référence (loi, convention, accord) et la date d'effet.";
  return null;
}

export function settlementTotal(s: Pick<HrExitSettlement, "leave_amount" | "severance_amount">): number {
  return Math.round((Number(s.leave_amount) + Number(s.severance_amount)) * 100) / 100;
}

/** Une pièce ne vaut que si la paie qui la porte est comptabilisée et ses variables approuvées. */
export function settlementState(s: HrExitSettlement): { label: string; final: boolean } {
  if (s.status === "cancelled") return { label: "Annulé", final: false };
  if (s.run_status === "posted") return { label: "Payé dans la paie comptabilisée", final: true };
  if (s.run_status === "reversed") return { label: "Paie contrepassée", final: false };
  const statuses = [s.leave_variable_status, s.severance_variable_status].filter(Boolean);
  if (statuses.includes("rejected")) return { label: "Variable rejetée", final: false };
  if (statuses.length && statuses.every((v) => v === "approved")) return { label: "Approuvé, paie à finaliser", final: false };
  return { label: "En attente d'approbation", final: false };
}

const money = (amount: number, currency: string | null) =>
  `${formatNumber(Number(amount), { minimumFractionDigits: 0, maximumFractionDigits: 2 })} ${currency ?? ""}`.trim();
const days = (n: number) => `${formatNumber(Number(n), { maximumFractionDigits: 3 })} j`;

/** Reçu pour solde de tout compte : rubriques de sortie de la dernière paie, signé par les deux parties. */
export function settlementDocument(s: HrExitSettlement): Omit<DocumentPdf, "company"> {
  const state = settlementState(s);
  const tenth = s.leave_method_used === "tenth";
  // Méthode du dixième : un seul montant global, la ventilation par type au taux journalier serait fausse.
  const rows: string[][] = tenth
    ? (Number(s.leave_amount) > 0 ? [["Indemnité de congés non pris · règle du dixième (plus favorable)", days(s.leave_days), "", money(s.leave_amount, s.currency)]] : [])
    : s.leave_detail.filter((l) => Number(l.days) > 0).map((l) => [
      `Indemnité de congés non pris · ${l.label}`, days(l.days),
      s.daily_rate == null ? "" : money(s.daily_rate, s.currency),
      money(Math.round(Number(l.days) * Number(s.daily_rate ?? 0) * 100) / 100, s.currency),
    ]);
  if (Number(s.severance_amount) > 0) {
    if (s.severance_overridden || !s.severance_detail?.length) {
      rows.push([s.severance_overridden ? "Indemnité de départ (montant arrêté, différent du calcul)" : "Indemnité de départ", "", "", money(s.severance_amount, s.currency)]);
    } else {
      for (const b of s.severance_detail) rows.push([
        `Indemnité de départ · ancienneté ${b.from_years} à ${b.to_years ?? "+"} an(s), ${formatNumber(Number(b.rate_pct))} % de l'assiette`,
        `${formatNumber(Number(b.years), { maximumFractionDigits: 2 })} an(s)`, "", money(b.amount, s.currency)]);
    }
  }
  return {
    title: "Reçu pour solde de tout compte",
    fileName: `solde-tout-compte-${s.matricule ?? s.employee_id}`,
    subtitle: `Dernière paie ${s.period}`,
    issuerTaxDetails: false,
    draft: !state.final,
    currency: s.currency,
    amountInWords: true,
    bankDetails: false,
    header: [["Salarié", s.employee_name], ["Matricule", s.matricule || "non renseigné"],
      ["Emploi", s.job_title || "non renseigné"],
      ["Date d'entrée", s.hire_date ? dateFr(s.hire_date) : "non renseignée"], ["Fin d'emploi", dateFr(s.exit_date)],
      ["Salaire de base", money(s.base_salary, s.currency)],
      ["Jours par mois retenus", s.daily_divisor == null ? "non paramétré" : String(s.daily_divisor)],
      ["Assiette de l'indemnité de départ", s.severance_base == null ? "non calculée" : money(s.severance_base, s.currency)],
      ["Règles appliquées", s.rules_reference || "saisie manuelle"],
      ["État", state.label]],
    columns: [{ label: "Élément" }, { label: "Quantité", align: "right" }, { label: tenth ? "" : "Taux journalier", align: "right" }, { label: "Montant", align: "right" }],
    rows,
    footer: [["Indemnité de congés non pris", money(s.leave_amount, s.currency)], ["Indemnité de départ", money(s.severance_amount, s.currency)],
      ["Total des éléments de sortie", money(settlementTotal(s), s.currency), true]],
    notes: `Ces éléments s'ajoutent au salaire de la dernière période, détaillé sur le bulletin de paie ${s.period}. Motif : ${s.reason}. `
      + "Calcul selon les paramètres de la société ; la conformité au droit applicable relève de sa validation réglementaire.",
    signatures: ["L'employeur", "Le salarié (lu et approuvé, pour solde de tout compte)"],
  };
}

/** Certificat de travail : dates d'entrée et de sortie, emploi occupé. Aucun montant. */
export function workCertificateDocument(s: HrExitSettlement, companyName: string): Omit<DocumentPdf, "company"> {
  return {
    title: "Certificat de travail",
    fileName: `certificat-travail-${s.matricule ?? s.employee_id}`,
    issuerTaxDetails: false,
    bankDetails: false,
    amountInWords: false,
    draft: s.status !== "prepared",
    header: [["Salarié", s.employee_name], ["Matricule", s.matricule || "non renseigné"],
      ["Emploi occupé", s.job_title || "non renseigné"],
      ["Date d'entrée", s.hire_date ? dateFr(s.hire_date) : "non renseignée"], ["Date de sortie", dateFr(s.exit_date)]],
    columns: [{ label: "Attestation" }],
    rows: [[`${companyName || "La société"} certifie avoir employé ${s.employee_name} du ${s.hire_date ? dateFr(s.hire_date) : "(date d'entrée non renseignée)"} `
      + `au ${dateFr(s.exit_date)}${s.job_title ? `, en qualité de ${s.job_title}` : ""}.`],
      ["Ce certificat est délivré à l'intéressé(e) pour servir et valoir ce que de droit. Il est libre de tout engagement."]],
    footer: [],
    signatures: ["L'employeur (nom, qualité, cachet)"],
  };
}
