import { tr } from "@/i18n";
import { useTranslation } from "react-i18next";
import { useState } from "react";
import { FileSpreadsheet, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { type CampaignCountEntry, type CampaignStage, type InventoryCampaignItem } from "@/lib/inventory-campaign";
import { countSheetColumns, countSheetRows, countStageName, parseCampaignCountWorkbook } from "@/lib/inventory-campaign-workbook";
import { exportToXLSX } from "@/lib/xlsx";
import { formatNumber } from "@/lib/locale-format";
import { DocumentPrintButtons } from "@/components/DocumentDetail";
import { inventoryCountSheetDocument } from "@/lib/inventory-print";

export function InventoryCampaignSheet({ campaignId, reference, stage, items, disabled, onImport, warehouseLabel }: {
  campaignId: string; reference: string | null; stage: CampaignStage; items: InventoryCampaignItem[];
  disabled: boolean; onImport: (entries: CampaignCountEntry[]) => Promise<void>; warehouseLabel?: string;
}) {
  useTranslation("inventory");
  const [reading, setReading] = useState(false);
  const [pending, setPending] = useState<CampaignCountEntry[]>([]);
  const [error, setError] = useState("");
  const [imported, setImported] = useState(0);
  const blocked = disabled || reading;
  const inputId = `inventaire-excel-${stage}-${campaignId}`;
  const sheetName = countStageName(stage);
  const itemNames = new Map(items.map((item) => [item.item_id, `${item.code} — ${item.name}`]));

  const read = async (file: File) => {
    setPending([]);
    setImported(0);
    setError("");
    setReading(true);
    try {
      if (!/\.xlsx$/i.test(file.name) || file.size > 10 * 1024 * 1024) {
        throw new Error(tr("inventory:campaign.choose_an_xlsx_workbook_of_10"));
      }
      setPending(await parseCampaignCountWorkbook(await file.arrayBuffer(), campaignId, stage, items));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : tr("inventory:campaign.the_workbook_could_not_be_opened"));
    } finally { setReading(false); }
  };

  const save = async () => {
    setError("");
    try {
      await onImport(pending);
      setImported(pending.length);
      setPending([]);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : tr("inventory:campaign.the_quantities_could_not_be_saved"));
    }
  };

  return <div className="space-y-2 rounded-md border bg-muted/20 p-3">
    <p className="text-sm font-medium">{tr("inventory:campaign.bulk_entry_with_excel")}</p>
    <p className="text-sm text-muted-foreground">
      {tr("inventory:campaign.fill_in_the_counted_quantity_column")}
    </p>
    <div className="flex flex-wrap items-end gap-3">
      <Button size="sm" variant="outline" disabled={blocked || !items.length}
        onClick={() => exportToXLSX(countSheetRows(campaignId, reference, stage, items, warehouseLabel), countSheetColumns,
          `${stage === "first" ? tr("inventory:campaign.sheet_file") : tr("inventory:campaign.resheet_file")}-${reference ?? campaignId}`, sheetName)}>
        <FileSpreadsheet className="mr-1 h-4 w-4" />{tr("inventory:campaign.download_the_excel_sheet")}
      </Button>
      <DocumentPrintButtons testId="count-sheet-print" excel={false} disabled={blocked || !items.length}
        build={() => inventoryCountSheetDocument({ campaignId, reference, stage, items, warehouseLabel })} />
      <div className="space-y-1">
        <Label htmlFor={inputId}>{tr("inventory:campaign.import_the_completed_sheet_xlsx")}</Label>
        <Input id={inputId} type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          disabled={blocked || !items.length} onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (file) void read(file);
          }} />
      </div>
    </div>
    {reading && <p role="status">{tr("inventory:campaign.reading_the_workbook")}</p>}
    {error && <p role="alert" className="whitespace-pre-line text-sm text-destructive">{error}</p>}
    {!!pending.length && <div className="space-y-2">
      <p className="text-sm">{tr("inventory:campaign.ready", { n: pending.length })}</p>
      <details className="text-sm">
        <summary className="cursor-pointer font-medium">{tr("inventory:campaign.check_the_first_lines")}</summary>
        <ul className="my-1 list-disc pl-5">{pending.slice(0, 10).map((entry) =>
          <li key={entry.item_id}>{itemNames.get(entry.item_id)} : {formatNumber(entry.quantity)}</li>)}</ul>
        {pending.length > 10 && <p>{tr("inventory:campaign.more_lines", { n: pending.length - 10 })}</p>}
      </details>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={() => void save()} disabled={blocked}><Upload className="mr-1 h-4 w-4" />{tr("inventory:campaign.confirm_the_import")}</Button>
        <Button size="sm" variant="ghost" onClick={() => setPending([])} disabled={blocked}>{tr("inventory:campaign.discard_the_file")}</Button>
      </div>
    </div>}
    {!!imported && <p role="status" className="text-sm">{tr("inventory:campaign.imported", { n: imported })}</p>}
  </div>;
}
