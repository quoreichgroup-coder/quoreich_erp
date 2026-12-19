import { formatDecimalText } from "@/lib/locale-format";

export type ProductionBomState = "draft" | "submitted" | "approved" | "rejected";
export interface ProductionItem {
  id: string; code: string; name: string; unit_id: string; unit: string;
  status: string; item_type: string; procurement_mode: string; unit_active?: boolean;
}
export interface ProductionSite {
  id: string; tenant_id: string; code: string; name: string; active: boolean; timezone: string;
}
export interface ProductionContext {
  tenant_id: string; items: ProductionItem[]; sites: ProductionSite[];
  default_timezone?: string | null;
  can_manage: boolean; can_approve: boolean; can_manage_sites: boolean;
}
export interface ProductionWorkCenterSource {
  id: string; code: string; name: string; version: number; active: boolean;
  hours_per_day: string; headcount: number; calendar_id: string | null;
  calendar_version: number | null; calendar_name: string | null; calendar_active: boolean | null;
}
export interface ProductionResourceBinding {
  id: string; tenant_id: string; site_id: string; work_center_id: string;
  site_code: string; site_name: string; active: boolean; row_version: number;
  source_snapshot: ProductionWorkCenterSource; current_source: ProductionWorkCenterSource;
  source_changed: boolean; usable: boolean; availability: "UNKNOWN";
}
export interface ProductionResourceContext {
  tenant_id: string; can_manage: boolean; maintenance_active: boolean; sites: ProductionSite[];
  bindings: ProductionResourceBinding[]; work_centers: ProductionWorkCenterSource[];
}
export interface ProductionRoutingSource {
  id: string; code: string; revision: number; row_version: number; site_id: string; site_name: string;
  item_id: string; item_name: string; unit_id: string; unit_name: string; base_quantity: string;
  valid_from: string; valid_until: string | null;
}
export interface ProductionRoutingContext {
  tenant_id: string; can_manage: boolean; sources: ProductionRoutingSource[]; bindings: ProductionResourceBinding[];
  can_approve?: boolean;
}
export interface ProductionRoutingOperation {
  id?: string; position: number; name: string; binding_id: string; binding_version: number;
  setup_minutes: string; run_minutes: string; resource_snapshot: ProductionWorkCenterSource;
  resource_valid: boolean; resource_current: ProductionResourceBinding;
}
export interface ProductionRoutingSummary {
  id: string; code: string; revision: number; row_version: number; state: ProductionBomState; name: string; is_latest?: boolean;
  item_id: string; site_id: string;
}
export interface ProductionRouting extends ProductionRoutingSummary {
  tenant_id: string; base_quantity: string; item_name: string; item_code: string; site_name: string; unit_name: string;
  source_bom_id: string;
  source_bom_snapshot: Pick<ProductionRoutingSource, "id" | "code" | "revision" | "row_version" | "site_id" | "item_id" | "unit_id" | "base_quantity" | "valid_from" | "valid_until">;
  operations: ProductionRoutingOperation[];
  source_id?: string | null; source?: ProductionRevisionReference | null;
  valid_from?: string | null; valid_until?: string | null; site_timezone?: string;
  created_by?: string; updated_by?: string; submitted_by?: string | null;
  created_by_name?: string | null; submitted_by_name?: string | null; approved_by_name?: string | null;
  events?: { id: string; action: string; actor_id?: string; actor_name: string | null; created_at: string; snapshot?: { reason?: string | null;
    operation_source?: { code: string; revision: number; position: number; target_position: number; name: string };
    template_source?: { id: string; code: string; revision: number; row_version: number } } }[];
}
export interface ProductionRoutingCalculation {
  tenant_id: string; routing_id: string; row_version: number; quantity: string; unit: "minute"; availability: "UNKNOWN";
  operations: { position: number; name: string; minutes: { numerator: string; denominator: string } }[];
  total_minutes: { numerator: string; denominator: string };
}
export interface ProductionVersionSource {
  id: string; code: string; revision: number; row_version: number; item_id: string; site_id: string; unit_id: string;
  base_quantity: string; valid_from: string; valid_until: string | null;
  item_name?: string; site_name?: string; unit_name?: string; name?: string;
}
export interface ProductionVersionContext {
  tenant_id: string; can_manage: boolean; can_approve: boolean;
  boms: ProductionVersionSource[]; routings: ProductionVersionSource[];
}
export interface ProductionVersion {
  tenant_id: string; id: string; code: string; name: string; row_version: number; state: ProductionBomState; active: boolean;
  bom_id: string; routing_id: string; item_id: string; item_code: string; item_name: string; site_id: string; site_name: string; unit_name: string;
  bom: ProductionVersionSource; routing: ProductionVersionSource;
  source_snapshot: { bom: ProductionBom; routing: ProductionRouting };
  valid_from: string; valid_until: string | null; lot_min: string | null; lot_max: string | null;
  created_by: string; updated_by: string; submitted_by: string | null; approved_by_name?: string | null;
  check: { consistent: boolean; selectable: boolean; reasons: string[] };
  events?: ProductionBomEvent[];
}
export interface ProductionVersionCalculation {
  tenant_id: string; version: ProductionVersion; date: string; quantity: string;
  requirements: Omit<ProductionCalculation, "totals"> & { path_codes?: Record<string, string>; totals: (Omit<ProductionContribution, "path"> & { item_code: string; item_name: string; unit_name: string })[] };
  times: ProductionRoutingCalculation;
}
export interface ProductionBomSummary {
  id: string; tenant_id?: string; code: string; revision: number; row_version: number;
  state: ProductionBomState; item_id: string; site_id: string; is_latest?: boolean;
}
export interface ProductionBomLine {
  id?: string; child_bom_id?: string | null; item_id: string; quantity: string;
}
export interface ProductionRevisionReference {
  id: string; code: string; revision: number; valid_from?: string | null; valid_until?: string | null;
}
export interface ProductionBomEvent {
  id: string; action: string; created_at: string; actor_name?: string | null; actor_id?: string;
  snapshot?: { reason?: string | null; replacement?: ProductionRevisionReference };
}
export interface ProductionBom extends ProductionBomSummary {
  tenant_id: string; base_quantity: string; lines: ProductionBomLine[];
  created_by?: string; updated_by?: string; submitted_by?: string | null;
  valid_from?: string | null; valid_until?: string | null;
  source?: ProductionRevisionReference | null; replacement?: ProductionRevisionReference | null;
  created_by_name?: string | null; submitted_by_name?: string | null; approved_by_name?: string | null;
  events?: ProductionBomEvent[];
  review_constraints?: {
    valid_from: string | null; valid_until: string | null; has_common_period: boolean;
    children: (ProductionRevisionReference & { row_version: number; state: ProductionBomState })[];
  };
}
export interface ProductionContribution {
  item_id: string; unit_id: string; numerator: string; denominator: string; path: string[];
}
export interface ProductionCalculation {
  tenant_id: string; bom_id: string; row_version: number; date: string; quantity: string;
  contributions: ProductionContribution[]; totals: Omit<ProductionContribution, "path">[];
}

/** Retain every decimal digit; quantities never pass through Number/parseFloat. */
export function normalizeProductionQuantity(input: string): string | null {
  const text = input.trim();
  if (!/^\d{1,18}([.,]\d{1,9})?$/.test(text) || !/[1-9]/.test(text)) return null;
  return text.replace(",", ".");
}
export function normalizeProductionMinutes(input: string): string | null {
  const text = input.trim();
  return /^\d{1,18}([.,]\d{1,9})?$/.test(text) ? text.replace(",", ".") : null;
}

/** Compare positive catalogue quantities exactly at the supported nine decimal places. */
function quantitySortKey(value: string): string {
  const [integer, fraction = ""] = value.split(".");
  return integer.padStart(18, "0") + fraction.padEnd(9, "0");
}

export function versionMatchesDemand(version: ProductionVersion, date: string, quantity: string): boolean {
  if (!version.check.selectable) return false;
  if (date && (date < version.valid_from || (version.valid_until && date >= version.valid_until))) return false;
  if (!quantity.trim()) return true;
  const normalized = normalizeProductionQuantity(quantity);
  if (!normalized) return false;
  const lot = quantitySortKey(normalized);
  return !(version.lot_min && lot < quantitySortKey(version.lot_min)) && !(version.lot_max && lot > quantitySortKey(version.lot_max));
}

/** Group integers for display without converting exact fractions to a binary float. */
export function formatProductionFraction(numerator: string, denominator: string): string {
  if (!/^\d+$/.test(numerator) || !/^[1-9]\d*$/.test(denominator)) return `${numerator} / ${denominator}`;
  const top = formatDecimalText(numerator);
  return denominator === "1" ? top : `${top} / ${formatDecimalText(denominator)}`;
}

export function productionSiteToday(timezone: string, now = new Date()): string {
  try {
    const parts = new Intl.DateTimeFormat("en", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" })
      .formatToParts(now);
    const part = (type: Intl.DateTimeFormatPartTypes) => parts.find(value => value.type === type)?.value;
    return `${part("year")}-${part("month")}-${part("day")}`;
  } catch {
    // PostgreSQL and the browser can ship different timezone databases. Ask for
    // an explicit date rather than inventing the site's calendar or crashing.
    return "";
  }
}
