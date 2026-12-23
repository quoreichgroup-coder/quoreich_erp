import { tr } from "@/i18n";
import { formatDate, formatNumber } from "@/lib/locale-format";

/**
 * Maintenance après MVP, lot E3a (V460) : garanties reçues pour un équipement (constructeur, fournisseur, prestataire).
 * L'état est calculé par la base (date et compteur, premier terme atteint) ; ce module ne fait que présenter et
 * préparer les requêtes.
 */
export type WarrantyKind = "manufacturer" | "supplier" | "contractor";
export type WarrantyCoverage = "parts" | "labour" | "both";
export type WarrantyState = "active" | "upcoming" | "expired_date" | "expired_counter" | "inactive";
/** Paramètre société : aucun contrôle, avertir, ou motif exigé à la libération d'un ordre. */
export type WarrantyCheck = "off" | "warn" | "reason";
export type WarrantyFilter = "all" | "active" | "expiring" | "expired";

export interface Warranty {
  id: string; version: number; equipment_id: string; equipment_code: string; equipment_name: string;
  kind: WarrantyKind; supplier_id: string | null; guarantor: string | null; guarantor_name: string | null;
  starts_on: string; ends_on: string; coverage: WarrantyCoverage; contract_ref: string | null; note: string | null; active: boolean;
  point_id: string | null; counter_limit: number | null; point_code: string | null; point_label: string | null; unit: string | null;
  reading: number | null; reading_at: string | null;
  state: WarrantyState; days_left: number | null; expiring: boolean;
}

export interface WarrantiesData {
  today: string; check: WarrantyCheck; alert_days: number | null;
  /** Date de fin connue des Immobilisations : simple information, jamais recopiée. */
  asset_warranty_expiry: string | null;
  warranties: Warranty[];
  // Listes de choix : seulement pour qui peut saisir une garantie.
  equipment?: { id: string; code: string; name: string }[];
  suppliers?: { id: string; name: string }[];
  counters?: { id: string; equipment_id: string; code: string; label: string; unit: string | null }[];
}

export const WARRANTY_KINDS: WarrantyKind[] = ["manufacturer", "supplier", "contractor"];
export const WARRANTY_COVERAGES: WarrantyCoverage[] = ["both", "parts", "labour"];
export const WARRANTY_CHECKS: WarrantyCheck[] = ["off", "warn", "reason"];
export const WARRANTY_FILTERS: WarrantyFilter[] = ["all", "active", "expiring", "expired"];

export const kindLabel = (k: WarrantyKind) => tr(`maintenance:warranties.kind_${k}`);
export const coverageLabel = (c: WarrantyCoverage) => tr(`maintenance:warranties.coverage_${c}`);
export const stateLabel = (s: WarrantyState) => tr(`maintenance:warranties.state_${s}`);
export const checkLabel = (c: WarrantyCheck) => tr(`maintenance:warranties.check_${c}`);
export const filterLabel = (f: WarrantyFilter) => tr(`maintenance:warranties.filter_${f}`);

const quantity = (n: number) => formatNumber(Number(n), { maximumFractionDigits: 2 });

/** « 4 000 h (relevé 3 200 h) », ou tiret pour une garantie à la date seule. */
export function counterText(w: Pick<Warranty, "counter_limit" | "unit" | "reading">): string {
  if (w.counter_limit == null) return "—";
  const unit = w.unit ? ` ${w.unit}` : "";
  const limit = `${quantity(w.counter_limit)}${unit}`;
  return w.reading == null ? tr("maintenance:warranties.counter_no_reading", { limit })
    : tr("maintenance:warranties.counter_reading", { limit, reading: `${quantity(w.reading)}${unit}` });
}

export const activeWarranties = (data: WarrantiesData | undefined): Warranty[] =>
  (data?.warranties ?? []).filter((w) => w.state === "active");

/** Texte du bandeau « sous garantie » ; rien si la société a désactivé le contrôle ou si aucune garantie ne court. */
export function warrantyNotice(data: WarrantiesData | undefined): string | null {
  const current = activeWarranties(data);
  if (!data || data.check === "off" || current.length === 0) return null;
  return tr("maintenance:warranties.notice", { list: current.map((w) => tr("maintenance:warranties.notice_item", {
    kind: kindLabel(w.kind).toLowerCase(), guarantor: w.guarantor_name ?? "—", end: formatDate(w.ends_on),
    coverage: coverageLabel(w.coverage).toLowerCase() })).join(" ; ") });
}

/** Vrai quand la société exige un motif pour libérer un ordre sur cet équipement. */
export const needsReleaseReason = (data: WarrantiesData | undefined): boolean =>
  data?.check === "reason" && activeWarranties(data).length > 0;

export function filterWarranties(rows: readonly Warranty[], filter: WarrantyFilter): Warranty[] {
  if (filter === "active") return rows.filter((w) => w.state === "active");
  if (filter === "expiring") return rows.filter((w) => w.expiring);
  if (filter === "expired") return rows.filter((w) => w.state === "expired_date" || w.state === "expired_counter");
  return [...rows];
}

export interface WarrantyForm {
  equipment_id: string; kind: WarrantyKind; supplier_id: string; guarantor: string; starts_on: string; ends_on: string;
  point_id: string; counter_limit: string; coverage: WarrantyCoverage; contract_ref: string; note: string; active: boolean;
}

/** Nombre saisi à la française (« 4 000,5 ») ; null si vide, NaN si illisible. */
export function parseQuantity(text: string): number | null {
  const clean = text.replace(/[\s\u00a0\u202f]/g, "").replace(",", ".");
  if (!clean) return null;
  return /^\d+(\.\d+)?$/.test(clean) ? Number(clean) : Number.NaN;
}

/** Premier défaut de saisie, dans les mots de l'utilisateur ; null si la garantie peut être envoyée. La base refait ces contrôles. */
export function warrantyFormIssue(f: WarrantyForm): string | null {
  if (!f.equipment_id) return tr("maintenance:warranties.issue_equipment");
  if (f.kind !== "manufacturer" && !f.supplier_id) return tr("maintenance:warranties.issue_supplier");
  if (!f.supplier_id && !f.guarantor.trim()) return tr("maintenance:warranties.issue_guarantor");
  if (!f.starts_on || !f.ends_on) return tr("maintenance:warranties.issue_dates");
  if (f.ends_on < f.starts_on) return tr("maintenance:warranties.issue_order");
  if (f.point_id) {
    const limit = parseQuantity(f.counter_limit);
    if (limit == null || Number.isNaN(limit) || limit <= 0) return tr("maintenance:warranties.issue_counter");
  }
  return null;
}

export function warrantyPayload(f: WarrantyForm, existing: Pick<Warranty, "id" | "version"> | null): Record<string, unknown> {
  return {
    ...(existing ? { id: existing.id, expected_version: existing.version } : { equipment_id: f.equipment_id }),
    kind: f.kind, supplier_id: f.supplier_id || null, guarantor: f.supplier_id ? null : f.guarantor.trim() || null,
    starts_on: f.starts_on, ends_on: f.ends_on,
    point_id: f.point_id || null, counter_limit: f.point_id ? parseQuantity(f.counter_limit) : null,
    coverage: f.coverage, contract_ref: f.contract_ref.trim() || null, note: f.note.trim() || null, active: f.active,
  };
}

export type WarrantyExportRow = ReturnType<typeof warrantyExportRows>[number];

export const warrantyExportColumns = (): { key: keyof WarrantyExportRow; header: string }[] => [
  { key: "equipement", header: tr("maintenance:warranties.equipment") }, { key: "type", header: tr("maintenance:warranties.kind") },
  { key: "garant", header: tr("maintenance:warranties.guarantor") }, { key: "debut", header: tr("maintenance:warranties.starts_on") },
  { key: "fin", header: tr("maintenance:warranties.ends_on") }, { key: "compteur", header: tr("maintenance:warranties.counter") },
  { key: "couverture", header: tr("maintenance:warranties.coverage") }, { key: "contrat", header: tr("maintenance:warranties.contract_ref") },
  { key: "etat", header: tr("maintenance:warranties.state") }, { key: "jours_restants", header: tr("maintenance:warranties.days_left") },
];

export const warrantyExportRows = (rows: readonly Warranty[]) => rows.map((w) => ({
  equipement: `${w.equipment_code} — ${w.equipment_name}`, type: kindLabel(w.kind), garant: w.guarantor_name ?? "",
  debut: w.starts_on, fin: w.ends_on, compteur: w.counter_limit == null ? "" : counterText(w), couverture: coverageLabel(w.coverage),
  contrat: w.contract_ref ?? "", etat: stateLabel(w.state), jours_restants: w.days_left ?? "",
}));
