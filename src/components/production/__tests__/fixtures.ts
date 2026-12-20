import type { ProductionBom, ProductionContext } from "@/lib/production";

export function context(): ProductionContext {
  return { tenant_id: "tenant", can_manage: true, can_approve: true, can_manage_sites: true,
    sites: [{ id: "site", tenant_id: "tenant", code: "SITE", name: "Atelier", active: true, timezone: "UTC" }],
    items: [
      { id: "product", code: "P", name: "Produit", unit_id: "unit", unit: "pièce", unit_active: true, status: "active", item_type: "stock", procurement_mode: "manufactured" },
      { id: "part", code: "A", name: "Sous-ensemble A", unit_id: "unit", unit: "pièce", unit_active: true, status: "active", item_type: "stock", procurement_mode: "manufactured" },
    ] };
}

export function bom(overrides: Partial<ProductionBom> = {}): ProductionBom {
  return { id: "bom", tenant_id: "tenant", code: "BOM-000001", revision: 2, row_version: 3, state: "draft", is_latest: true,
    site_id: "site", item_id: "product", base_quantity: "1", created_by: "author", updated_by: "author",
    valid_from: "2027-01-01", valid_until: "2028-01-01", lines: [{ id: "line", item_id: "part", quantity: "2" }], ...overrides };
}
