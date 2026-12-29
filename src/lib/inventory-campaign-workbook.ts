import { lazyValue } from "@/i18n/lazy-value";
import { i18n, tr } from "@/i18n";
import { formatDateTime } from "@/lib/locale-format";
import type { XlsxColumn } from "@/lib/xlsx";
import { readWorkbook } from "@/lib/xlsx-read";
import { CAMPAIGN_SCOPE_LABEL, CAMPAIGN_STATUS_LABEL, campaignName, parseInventoryCount, type CampaignCatalogCursor, type CampaignCatalogFilters,
  type CampaignCatalogPage, type CampaignCatalogRow, type CampaignCountEntry, type CampaignStage,
  type InventoryCampaignItem } from "@/lib/inventory-campaign";

/**
 * La feuille est exportée puis relue : une feuille téléchargée dans une langue reste valable après un changement de
 * langue. Chaque colonne et chaque étape garde donc ses deux écritures, [français, anglais].
 */
const STAGES: Record<CampaignStage, readonly [string, string]> = { first: ["Comptage initial", "Initial count"], recount: ["Recomptage", "Recount"] };
const HEADERS = {
  campaign: ["Identifiant campagne", "Campaign ID"], stage: ["Étape", "Stage"], item: ["Identifiant article", "Item ID"],
  code: ["Code article", "Item code"], unit: ["Unité", "Unit"], quantity: ["Quantité comptée", "Counted quantity"],
  reference: ["Référence campagne", "Campaign reference"], warehouse: ["Dépôt", "Warehouse"], name: ["Désignation", "Name"],
} as const;
const written = (texts: readonly [string, string]) => texts[i18n.language?.startsWith("en") ? 1 : 0];
export const countStageName = (stage: CampaignStage) => written(STAGES[stage]);
type CountSheetRow = {
  campaign: string; reference: string; stage: string; item: string; code: string; name: string; unit: string;
  quantity: number | null; warehouse: string;
};

export const countSheetColumns: XlsxColumn<CountSheetRow>[] = lazyValue(() => ([
  ["reference", 24], ["warehouse", 30], ["code", 18], ["name", 35], ["unit", 12], ["quantity", 20], ["stage", 20], ["campaign", 40], ["item", 40],
] as const).map(([key, width]) => ({ key, header: written(HEADERS[key]), width })));

export function countSheetRows(campaign: string, reference: string | null, stage: CampaignStage, items: InventoryCampaignItem[], warehouseLabel = ""): CountSheetRow[] {
  return items.map((item) => ({
    campaign, reference: reference ?? campaign, stage: countStageName(stage), item: item.item_id,
    code: item.code, name: item.name, unit: item.unit, quantity: null, warehouse: warehouseLabel,
  }));
}

export async function parseCampaignCountWorkbook(
  buffer: ArrayBuffer, campaign: string, stage: CampaignStage, items: InventoryCampaignItem[],
): Promise<CampaignCountEntry[]> {
  const { headers, records } = await readWorkbook(buffer);
  const required = ["campaign", "stage", "item", "code", "unit", "quantity"] as const;
  const found = required.map((key) => headers.filter((value) => (HEADERS[key] as readonly string[]).includes(value)));
  if (found.some((matches) => matches.length !== 1)) {
    throw new Error(tr("inventory:campaign.the_sheet_columns_do_not_match"));
  }
  const [campaignHeader, stageHeader, itemHeader, codeHeader, unitHeader, quantityHeader] = found.map(([header]) => header);
  const expected = new Map(items.map((item) => [item.item_id, item]));
  const seen = new Set<string>();
  const errors: string[] = [];
  const entries: CampaignCountEntry[] = [];
  for (const [i, row] of records.entries()) {
    const raw = row[quantityHeader];
    if (!raw) continue;
    const item = row[itemHeader];
    const expectedItem = expected.get(item);
    const quantity = parseInventoryCount(raw);
    const position = tr("inventory:campaign.entry", { n: i + 1 });
    if (row[campaignHeader] !== campaign) errors.push(tr("inventory:campaign.e_campaign", { position }));
    else if (!STAGES[stage].includes(row[stageHeader])) errors.push(tr("inventory:campaign.e_stage", { position }));
    else if (!expectedItem) errors.push(tr("inventory:campaign.e_item", { position }));
    else if (row[codeHeader] !== expectedItem.code.trim() || row[unitHeader] !== expectedItem.unit.trim()) {
      errors.push(tr("inventory:campaign.e_unit", { position }));
    }
    else if (seen.has(item)) errors.push(tr("inventory:campaign.e_dup", { position }));
    else if (quantity === null) errors.push(tr("inventory:campaign.e_qty", { position }));
    else {
      seen.add(item);
      entries.push({ item_id: item, quantity });
    }
  }
  if (errors.length) {
    throw new Error(`${errors.slice(0, 6).join("\n")}${errors.length > 6 ? `\n${tr("inventory:campaign.more_errors", { n: errors.length - 6 })}` : ""}`);
  }
  if (!entries.length) throw new Error(tr("inventory:campaign.no_quantity_entered_an_empty_cell"));
  if (entries.length > 5000) throw new Error(tr("inventory:campaign.import_at_most_5_000_quantities"));
  return entries;
}

type FetchCatalogPage = (filters: CampaignCatalogFilters, cursor: CampaignCatalogCursor | null, forExport: boolean) => Promise<CampaignCatalogPage>;

export async function readCampaignCatalogAll(filters: CampaignCatalogFilters, fetchPage: FetchCatalogPage): Promise<CampaignCatalogRow[]> {
  const result: CampaignCatalogRow[] = [];
  const seen = new Set<string>();
  let cursor: CampaignCatalogCursor | null = null;
  do {
    const page = await fetchPage(filters, cursor, true);
    for (const row of page.campaigns) {
      if (seen.has(row.id)) throw new Error(tr("inventory:campaign.the_catalogue_changed_during_the_export"));
      seen.add(row.id);
      result.push(row);
    }
    if (result.length > 1_048_575) throw new Error(tr("inventory:campaign.too_many_campaigns_for_one_excel"));
    if (page.next && (!page.campaigns.length || (page.next.id === cursor?.id && page.next.opened_at === cursor.opened_at))) {
      throw new Error(tr("inventory:campaign.catalogue_paging_was_interrupted_run_the"));
    }
    cursor = page.next;
  } while (cursor);
  return result;
}

export const formatCatalogDate = (date: string) => formatDateTime(date);

export function catalogueWorkbookRows(rows: CampaignCatalogRow[]) {
  return rows.map((row) => ({
    reference: campaignName(row.reference, row.opened_at), warehouse: row.warehouse_code, warehouseName: row.warehouse_name,
    state: CAMPAIGN_STATUS_LABEL[row.state], scope: CAMPAIGN_SCOPE_LABEL[row.item_scope],
    opened: formatCatalogDate(row.opened_at), updated: formatCatalogDate(row.updated_at),
    submitted: row.submitted_at ? formatCatalogDate(row.submitted_at) : "",
    validated: row.validated_at ? formatCatalogDate(row.validated_at) : "",
    cancelled: row.cancelled_at ? formatCatalogDate(row.cancelled_at) : "",
    total: row.total_lines, counted: row.counted_lines, recount: row.recount_lines, recounted: row.recounted_lines, id: row.id,
  }));
}

export const catalogueWorkbookColumns: XlsxColumn<ReturnType<typeof catalogueWorkbookRows>[number]>[] = lazyValue(() => [
  { key: "reference", header: tr("inventory:campaign.campaign_reference"), width: 40 }, { key: "warehouse", header: tr("inventory:campaign.warehouse_code"), width: 16 },
  { key: "warehouseName", header: tr("inventory:campaign.warehouse"), width: 30 }, { key: "state", header: tr("inventory:campaign.status"), width: 22 },
  { key: "scope", header: tr("inventory:campaign.item_scope"), width: 37 },
  { key: "opened", header: tr("inventory:campaign.opened"), width: 20 }, { key: "updated", header: tr("inventory:campaign.last_decision"), width: 20 },
  { key: "submitted", header: tr("inventory:campaign.submitted_on"), width: 20 }, { key: "validated", header: tr("inventory:campaign.validated_on"), width: 20 },
  { key: "cancelled", header: tr("inventory:campaign.cancelled_on"), width: 20 },
  { key: "total", header: tr("inventory:campaign.items_to_count"), width: 18 }, { key: "counted", header: tr("inventory:campaign.items_counted"), width: 18 },
  { key: "recount", header: tr("inventory:campaign.recounts_required"), width: 20 }, { key: "recounted", header: tr("inventory:campaign.recounts_entered"), width: 20 },
  { key: "id", header: tr("inventory:campaign.campaign_id"), width: 43 },
]);
