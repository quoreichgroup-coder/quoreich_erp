import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatDate } from "@/lib/locale-format";
import type { TrackingChoice } from "@/lib/stock-tracking";
import type { useTrackedStock } from "@/hooks/use-stock-batches";

/** Numéros affichés à la fois ; au-delà, la recherche les trouve. */
const SHOWN = 50;

/** Choix facultatif du lot ou des numéros de série d'une sortie (ajustement négatif, rebut). */
export function StockTrackingChoice({ id, stock, value, onChange }: {
  id: string; stock: ReturnType<typeof useTrackedStock>; value: TrackingChoice; onChange: (value: TrackingChoice) => void;
}) {
  const { t } = useTranslation("inventory", { keyPrefix: "tracking" });
  const [search, setSearch] = useState("");
  if (!stock.tracked) return null;
  if (stock.isError) return <p role="alert" className="text-xs text-destructive">{stock.error?.message}</p>;
  if (stock.mode === "batch") return <div className="space-y-1.5">
    <Label className="text-xs" htmlFor={`${id}-batch`}>{t("batch")}</Label>
    <select id={`${id}-batch`} className="min-w-0 max-w-full w-full h-11 sm:h-8 rounded-md border border-input bg-background px-2 text-base sm:text-xs"
      value={value.batchId} onChange={(e) => onChange({ batchId: e.target.value, serials: [] })}>
      <option value="">{t("batch_auto")}</option>
      {stock.batches.map((b) => <option key={b.batch_id} value={b.batch_id}>
        {t(b.batch?.expiry_date ? "batch_option" : "batch_option_no_expiry", { number: b.batch?.batch_number ?? "", date: formatDate(b.batch?.expiry_date), qty: Number(b.quantity) })}</option>)}
    </select>
  </div>;
  const found = stock.serials.filter((s) => s.serial_number.toLowerCase().includes(search.trim().toLowerCase()));
  return <fieldset className="space-y-1.5">
    <legend className="text-xs font-medium">{t("serials")}</legend>
    <p className="text-xs text-muted-foreground">{t("serials_auto")}</p>
    {stock.serials.length > 10 && <Input aria-label={t("serials_search")} placeholder={t("serials_search")} className="h-11 sm:h-8 text-base sm:text-xs" value={search} onChange={(e) => setSearch(e.target.value)} />}
    <div className="max-h-40 space-y-1 overflow-y-auto rounded-md border border-border p-2">
      {found.slice(0, SHOWN).map((s) => <label key={s.id} className="flex min-h-8 items-center gap-2 text-xs">
        <input type="checkbox" checked={value.serials.includes(s.serial_number)} onChange={(e) => onChange({ batchId: "",
          serials: e.target.checked ? [...value.serials, s.serial_number] : value.serials.filter((n) => n !== s.serial_number) })} />
        {s.serial_number}</label>)}
      {found.length === 0 && <p className="text-xs text-muted-foreground">{t("serials_none")}</p>}
      {found.length > SHOWN && <p className="text-xs text-muted-foreground">{t("serials_more", { n: found.length - SHOWN })}</p>}
    </div>
    {value.serials.length > 0 && <p className="text-xs text-muted-foreground">{t("serials_chosen", { n: value.serials.length })}</p>}
  </fieldset>;
}
