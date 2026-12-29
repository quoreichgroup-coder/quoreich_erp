import { tr } from "@/i18n";
import type { DocumentPdf } from "@/lib/document-pdf";
import { formatDateTime, formatNumber } from "@/lib/locale-format";
import { campaignName, type CampaignStage, type InventoryCampaignItem } from "@/lib/inventory-campaign";

export type StockMovementPrintRow = {
  id: string; date: string; type: string; label: string;
  itemId?: string; code: string; name: string; unit: string | null;
  warehouseId?: string | null; warehouse: string;
  quantity: number; unitCost: number; value: number;
  referenceType?: string | null; referenceId?: string | null;
  journalEntryId?: string | null; journalPieceNumber?: string | null; reason?: string | null;
};

export type InventoryClosePrintLine = {
  item_id: string; code: string; name: string; category: string | null; unit?: string | null;
  qty: number; unit_cost: number; value: number;
};

export type InventoryClosePrintRow = {
  period: string; closed_at: string; closed_by: string | null;
  total_qty: number; total_value: number; items_count: number; snapshot: unknown;
};

export type InventoryClosePrintSnapshot = {
  currency: string | null; basis: string | null; asOf: string | null; historical: boolean; lines: InventoryClosePrintLine[];
};

/** Keep recorded fractions, including small or high-precision average costs. */
export function formatInventoryNumber(value: number | null | undefined): string {
  return value === null || value === undefined || !Number.isFinite(Number(value)) ? "—" : formatNumber(Number(value), { maximumFractionDigits: undefined, maximumSignificantDigits: 21 });
}

export function inventoryCloseBasisLabel(basis: string | null): string {
  return basis === "month_end_movement_history" ? tr("inventory:print.movements_and_costs_recorded_at_month") : basis || tr("inventory:print.undocumented_history");
}

/** Add the decimal representations received from the source, without binary sum artefacts. */
function decimalTotal(values: number[]): number {
  const terms = values.filter(Number.isFinite).map((value) => {
    const [coefficient, exponent = "0"] = String(value).split("e");
    const [integer, fraction = ""] = coefficient.split(".");
    return { digits: BigInt(integer + fraction), scale: fraction.length - Number(exponent) };
  });
  const scale = terms.reduce((maximum, term) => Math.max(maximum, term.scale), 0);
  const total = terms.reduce((sum, term) => sum + term.digits * 10n ** BigInt(scale - term.scale), 0n);
  return Number(`${total}e-${scale}`);
}

function quantityTotals(rows: { unit?: string | null; quantity: number }[], label: string): [string, string][] {
  const groups = new Map<string, number[]>();
  for (const row of rows) {
    const unit = row.unit?.trim();
    if (!unit) continue;
    const values = groups.get(unit);
    if (values) values.push(row.quantity);
    else groups.set(unit, [row.quantity]);
  }
  return [...groups].map(([unit, values]) => [`${label} (${unit})`, formatInventoryNumber(decimalTotal(values))]);
}

function completeTransfers(rows: StockMovementPrintRow[]): boolean {
  if (!rows.length || rows.some((row) => row.referenceType !== "stock_transfer" || !row.referenceId)) return false;
  const groups = new Map<string, StockMovementPrintRow[]>();
  for (const row of rows) groups.set(row.referenceId!, [...(groups.get(row.referenceId!) ?? []), row]);
  return [...groups.values()].every((group) => {
    if (group.length !== 2) return false;
    const outgoing = group.find((row) => row.type === "transfer_out");
    const incoming = group.find((row) => row.type === "transfer_in");
    return Boolean(outgoing && incoming && outgoing.quantity < 0 && incoming.quantity === -outgoing.quantity
      && (outgoing.itemId ?? outgoing.code) === (incoming.itemId ?? incoming.code)
      && outgoing.unit === incoming.unit && outgoing.warehouseId && incoming.warehouseId
      && outgoing.warehouseId !== incoming.warehouseId);
  });
}

export function stockMovementDocument(rows: StockMovementPrintRow[], currency: string | null): Omit<DocumentPdf, "company"> {
  const isTransfer = rows.length > 0 && rows.every((row) => row.type === "transfer_in" || row.type === "transfer_out");
  const complete = isTransfer && completeTransfers(rows);
  const title = isTransfer ? complete ? tr("inventory:print.stock_transfer_note") : tr("inventory:print.transfer_movement_statement")
    : rows.length && rows.every((row) => row.type === "adjustment") ? tr("inventory:print.stock_adjustment_note") : tr("inventory:print.stock_movement_note");
  const dates = rows.map((row) => row.date).sort();
  const currencyLabel = currency?.trim().toUpperCase() || tr("inventory:print.not_specified");
  const header: [string, string][] = [
    [tr("inventory:print.movements"), String(rows.length)], [tr("inventory:print.period"), dates.length ? `${dates[0]} → ${dates.at(-1)}` : "—"],
    [tr("inventory:print.types"), [...new Set(rows.map((row) => row.label))].join(", ")],
    [tr("inventory:print.warehouses"), [...new Set(rows.map((row) => row.warehouse || "—"))].join(", ")], [tr("inventory:print.currency"), currencyLabel],
  ];
  const references = [...new Set(rows.map((row) => row.referenceId).filter(Boolean))];
  if (complete) header.push([references.length === 1 ? tr("inventory:print.transfer_reference") : tr("inventory:print.transfer_references"), references.join(", ")]);
  const notes = [
    isTransfer && !complete ? tr("inventory:print.this_statement_covers_the_selected_movements") : "",
    rows.some((row) => !row.unit?.trim()) ? tr("inventory:print.quantities_without_a_unit_are_not") : "",
    !currency ? tr("inventory:print.the_accounting_currency_is_not_specified") : "",
  ].filter(Boolean).join("\n");
  return {
    title, fileName: `${complete ? "bon-transfert-stock" : isTransfer ? "releve-transferts-stock" : "bon-mouvements-stock"}-${dates.at(-1) ?? "selection"}`,
    amountInWords: false, orientation: "landscape", currency, header,
    columns: [{ label: tr("inventory:print.date") }, { label: tr("inventory:print.type") }, { label: tr("inventory:print.item") }, { label: tr("inventory:print.warehouse") }, { label: tr("inventory:print.unit") },
      { label: tr("inventory:print.quantity"), align: "right" }, { label: tr("inventory:print.unit_cost_in", { currency: currencyLabel }), align: "right" },
      { label: tr("inventory:print.value_in", { currency: currencyLabel }), align: "right" }, { label: tr("inventory:print.references") }, { label: tr("inventory:print.reason") }],
    rows: rows.map((row) => [row.date, row.label, [row.code, row.name].filter(Boolean).join(" — "), row.warehouse || "—", row.unit || tr("inventory:print.not_specified"),
      formatInventoryNumber(row.quantity), formatInventoryNumber(row.unitCost), formatInventoryNumber(row.value),
      [tr("inventory:print.movement_ref", { ref: row.id }), row.referenceType || row.referenceId ? tr("inventory:print.source_ref", { ref: [row.referenceType, row.referenceId].filter(Boolean).join(" / ") }) : "",
        row.journalPieceNumber ? tr("inventory:print.piece_ref", { ref: row.journalPieceNumber }) : "", row.journalEntryId ? tr("inventory:print.entry_ref", { ref: row.journalEntryId }) : ""].filter(Boolean).join("\n"), row.reason || "—"]),
    footer: [...quantityTotals(rows, tr("inventory:print.net_quantity")), [tr("inventory:print.net_value_in", { currency: currency || tr("inventory:print.currency_not_specified") }), formatInventoryNumber(decimalTotal(rows.map((row) => row.value))), true]],
    notes: notes || undefined, signatures: [tr("inventory:print.storekeeper"), tr("inventory:print.inventory_controller")],
  };
}

const nonempty = (value: unknown): string | null => typeof value === "string" && value.trim() ? value.trim() : null;

/** Legacy arrays carry neither a frozen currency nor an established valuation date. */
export function inventoryClosePrintSnapshot(snapshot: unknown): InventoryClosePrintSnapshot {
  const metadata = snapshot && !Array.isArray(snapshot) && typeof snapshot === "object" ? snapshot as Record<string, unknown> : null;
  const currency = nonempty(metadata?.currency)?.toUpperCase() ?? null;
  const basis = nonempty(metadata?.basis);
  const asOf = nonempty(metadata?.as_of);
  const lines = Array.isArray(snapshot) ? snapshot : Array.isArray(metadata?.lines) ? metadata.lines : [];
  return { currency, basis, asOf, historical: !currency || !basis || !asOf, lines: lines as InventoryClosePrintLine[] };
}

export function inventoryCloseDocument(row: InventoryClosePrintRow): Omit<DocumentPdf, "company"> {
  const snapshot = inventoryClosePrintSnapshot(row.snapshot);
  const currency = snapshot.currency;
  const currencyLabel = currency ?? tr("inventory:print.currency_not_frozen");
  const totalLabel = snapshot.historical ? tr("inventory:print.total_history", { currency: currencyLabel }) : tr("inventory:print.total_value_in", { currency: currencyLabel });
  return {
    title: tr("inventory:print.close_title", { period: row.period }), fileName: `cloture-stock-${row.period}`, amountInWords: false,
    orientation: "landscape", currency,
    header: [[tr("inventory:print.period"), row.period], [tr("inventory:print.items"), String(row.items_count)], [tr("inventory:print.closed_on"), formatDateTime(row.closed_at, undefined, undefined, true)],
      [tr("inventory:print.closed_by"), row.closed_by || tr("inventory:print.not_specified_2")], [tr("inventory:print.frozen_currency"), currency || tr("inventory:print.not_specified")],
      [tr("inventory:print.position_at"), snapshot.asOf || tr("inventory:print.not_frozen")], [tr("inventory:print.valuation_basis"), inventoryCloseBasisLabel(snapshot.basis)]],
    columns: [{ label: tr("inventory:print.code") }, { label: tr("inventory:print.item") }, { label: tr("inventory:print.category") }, { label: tr("inventory:print.unit") }, { label: tr("inventory:print.quantity"), align: "right" },
      { label: tr("inventory:print.unit_cost_in", { currency: currencyLabel }), align: "right" }, { label: tr("inventory:print.value_in", { currency: currencyLabel }), align: "right" }],
    rows: snapshot.lines.map((line) => [line.code, line.name, line.category || "—", line.unit || tr("inventory:print.not_specified"),
      formatInventoryNumber(line.qty), formatInventoryNumber(line.unit_cost), formatInventoryNumber(line.value)]),
    footer: [...quantityTotals(snapshot.lines.map((line) => ({ unit: line.unit, quantity: line.qty })), tr("inventory:print.total_quantity")),
      [totalLabel, formatInventoryNumber(row.total_value), true]],
    notes: snapshot.historical ? tr("inventory:print.historical_total_to_check_the_currency")
      : tr("inventory:print.quantities_and_valuation_from_the_closing"),
    signatures: [tr("inventory:print.prepared_by"), tr("inventory:print.checked_by")],
  };
}

export function inventoryCountSheetDocument({ campaignId, reference, stage, items, warehouseLabel }: {
  campaignId: string; reference: string | null; stage: CampaignStage;
  items: InventoryCampaignItem[]; warehouseLabel?: string;
}): Omit<DocumentPdf, "company"> {
  return {
    title: stage === "first" ? tr("inventory:print.count_sheet") : tr("inventory:print.recount_sheet"),
    fileName: `feuille-${stage === "first" ? "comptage" : "recomptage"}-${reference ?? campaignId}`,
    amountInWords: false, subtitle: tr("inventory:print.sheet_subtitle", { ref: campaignName(reference) }),
    header: [[tr("inventory:print.campaign"), campaignName(reference)], [tr("inventory:print.warehouse"), warehouseLabel?.trim() || tr("inventory:print.not_specified_2")],
      [tr("inventory:print.pass"), stage === "first" ? tr("inventory:print.first_count") : tr("inventory:print.recount")], [tr("inventory:print.items"), String(items.length)], [tr("inventory:print.count_date"), "____ / ____ / ________"]],
    columns: [{ label: tr("inventory:print.code") }, { label: tr("inventory:print.name") }, { label: tr("inventory:print.unit") }, { label: tr("inventory:print.counted_quantity"), align: "right" }, { label: tr("inventory:print.remarks") }],
    rows: items.map((item) => [item.code, item.name, item.unit ?? "", "", ""]), footer: [],
    notes: tr("inventory:print.physically_count_each_item_write_the"),
    signatures: [tr("inventory:print.counter"), tr("inventory:print.controller_another_person")],
  };
}
