export type EquipmentOrigin = "administrative" | "capitalized" | "stock";
export type EquipmentCondition = "serviceable" | "damaged" | "unserviceable";
export type EquipmentAvailability = "available" | "assigned" | "blocked";
export type EquipmentAction = "save" | "handover" | "reassign" | "return" | "inspect";

export type EquipmentHolder = { kind: "person" | "service"; name: string; profile_id: string | null };

export interface EquipmentSnapshot {
  id: string;
  code: string;
  name: string;
  origin: EquipmentOrigin;
  manufacturer_serial: string | null;
  model: string | null;
  item_id: string | null;
  item_code: string | null;
  item_name: string | null;
  asset_id: string | null;
  asset_code: string | null;
  base_quantity: string | null;
  base_unit: string | null;
  park_id: string | null;
  park_label: string | null;
  warehouse_id: string | null;
  warehouse_label: string | null;
  condition: EquipmentCondition;
  availability: EquipmentAvailability;
  location: string | null;
  accessories: string | null;
  version: number;
}

export interface Equipment extends EquipmentSnapshot {
  current_custody: { event_id: string; holder: EquipmentHolder; occurred_on: string; due_on: string | null } | null;
}

export interface EquipmentEvent {
  id: string;
  equipment_id: string;
  version: number;
  action: EquipmentAction;
  occurred_on: string;
  recorded_at: string;
  actor_id: string;
  actor_name: string;
  company_name: string;
  previous_custody_event_id: string | null;
  previous_holder: EquipmentHolder | null;
  holder: EquipmentHolder | null;
  due_on: string | null;
  location: string | null;
  condition: EquipmentCondition;
  reason: string | null;
  accessories: string | null;
  transfer_id: string | null;
  transfer_date: string | null;
  from_warehouse_label: string | null;
  to_warehouse_label: string | null;
  equipment_snapshot: EquipmentSnapshot;
}

type NamedReference = { id: string; name: string };
type CatalogReference = NamedReference & { code: string };
export type EquipmentOptions = {
  items: (CatalogReference & { unit: string; item_type: string })[];
  warehouses: (CatalogReference & { purpose: "stock" | "equipment_custody" })[];
  assets: CatalogReference[];
  people: NamedReference[];
};

export type EquipmentRead = { tenant_id: string; today: string; permissions: { assign: boolean; transfer: boolean; link_asset: boolean } };
export type EquipmentList = EquipmentRead & { equipment: Equipment[] };
export type EquipmentDetail = EquipmentRead & { equipment: Equipment; events: EquipmentEvent[] };
export type EquipmentOptionRead = EquipmentRead & { options: EquipmentOptions };
export type EquipmentMutation = { tenant_id: string; equipment: Equipment; event: EquipmentEvent };

export function equipmentQuantity(value: EquipmentSnapshot, language: string): string | null {
  if (value.base_quantity === null || value.base_quantity === undefined || !value.base_unit) return null;
  const point = new Intl.NumberFormat(language).formatToParts(1.1).find((part) => part.type === "decimal")?.value ?? ".";
  return `${value.base_quantity.replace(".", point)} ${value.base_unit}`;
}
