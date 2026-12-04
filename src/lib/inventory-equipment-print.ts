import type { DocumentPdf } from "@/lib/document-pdf";
import { equipmentQuantity, type EquipmentEvent, type EquipmentHolder } from "@/lib/inventory-equipment";

type Label = (key: string) => string;

export function holderText(holder: EquipmentHolder, label: Label): string {
  return `${holder.name} · ${label(`holderType.${holder.kind}`)}`;
}

export function equipmentCustodyDocument(event: EquipmentEvent, label: Label, language: string): DocumentPdf | null {
  if (event.action === "save" || event.action === "inspect") return null;
  const unit = event.equipment_snapshot;
  const header: [string, string][] = [
    [label("occurredOn"), event.occurred_on],
    [label("actor"), event.actor_name],
  ];
  if (event.holder) header.push([label("holder"), holderText(event.holder, label)]);
  if (event.action === "reassign" && event.previous_holder) header.push([label("previousHolder"), holderText(event.previous_holder, label)]);
  if (event.due_on) header.push([label("due"), event.due_on]);

  const fields: [string, string | null][] = [
    ["reference", event.id], ["code", unit.code], ["name", unit.name], ["serial", unit.manufacturer_serial], ["model", unit.model],
    ["article", unit.item_code && [unit.item_code, unit.item_name].filter(Boolean).join(" · ")],
    ["asset", unit.asset_code], ["quantity", equipmentQuantity(unit, language)],
    ["conditionLabel", label(`condition.${event.condition}`)], ["location", event.location],
    ["warehouse", unit.warehouse_label], ["accessories", event.accessories], ["reason", event.reason],
    ["physical.receipt", event.transfer_id], ["physical.postedOn", event.transfer_date],
    ["physical.from", event.from_warehouse_label], ["physical.to", event.to_warehouse_label],
  ];
  return {
    company: { name: event.company_name },
    title: label(`printTitle.${event.action}`),
    fileName: `equipment-${event.action}-${event.id}`,
    header,
    columns: [{ label: label("detail") }, { label: label("value") }],
    rows: fields.flatMap(([key, value]) => value ? [[label(key), value]] : []),
    footer: [],
    amountInWords: false,
    bankDetails: false,
    issuerTaxDetails: false,
    signatures: [label("printSignatures.issuer"), label("printSignatures.holder")],
  };
}
