import { useId, useState } from "react";
import { FilePlus2 } from "lucide-react";
import { toast } from "sonner";
import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";
import { useAssetCategoriesV75 } from "@/hooks/use-asset-accounting";
import { useAssetAcquisitionSources, useCancelAssetAcquisition, useCreateAssetFromInvoice } from "@/hooks/use-asset-acquisition";
import { formatDate, formatNumber } from "@/lib/locale-format";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

const selectClass = "h-10 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

export function AssetAcquisitionDialog({ disabled = false, primary = false }: { disabled?: boolean; primary?: boolean } = {}) {
  const { t } = useTranslation("assets");
  const id = useId();
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState({ tenantId: undefined as string | undefined, lineId: "", categoryId: "", date: "", split: "" as "" | "unit" | "line" });
  const sources = useAssetAcquisitionSources(open);
  const categories = useAssetCategoriesV75();
  const create = useCreateAssetFromInvoice();
  const loading = sources.isLoading || categories.isLoading;
  const failed = sources.isError || categories.isError;
  const line = choice.tenantId === sources.tenantId ? sources.data?.find(row => row.line_id === choice.lineId) : undefined;
  const matchingCategories = categories.data?.filter(category => category.gl_asset_account_id === line?.account_id
    && (category.useful_life_years ?? 0) > 0) ?? [];
  const categoryId = matchingCategories.some(category => category.id === choice.categoryId)
    ? choice.categoryId : matchingCategories.length === 1 ? matchingCategories[0].id : "";
  const category = matchingCategories.find(row => row.id === categoryId);
  const date = choice.date || line?.invoice_date || "";
  const quantity = Number(line?.quantity ?? 0);
  // Plusieurs unités entières : une fiche par unité est proposée par défaut (suivi, cession unité par unité).
  const splittable = Number.isInteger(quantity) && quantity > 1;
  const perUnit = splittable && (choice.split || "unit") === "unit";
  const reclassed = Number(line?.grni_cleared ?? 0);

  return (
    <Dialog open={open} onOpenChange={next => {
      if (create.isPending) return;
      if (next) {
        setChoice({ tenantId: sources.tenantId, lineId: "", categoryId: "", date: "", split: "" });
        create.reset();
      }
      setOpen(next);
    }}>
      <DialogTrigger asChild>
        <Button type="button" variant={primary ? "default" : "outline"} disabled={disabled}>
          <FilePlus2 aria-hidden="true" className="mr-2 size-4" /> {t("acquisition.from_invoice")}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("acquisition.title")}</DialogTitle>
          <DialogDescription>{t("acquisition.description")}</DialogDescription>
        </DialogHeader>
        {failed ? (
          <div className="space-y-2" role="alert">
            {sources.isError && <p className="text-sm text-destructive">{sources.error?.message ?? t("acquisition.lines_unavailable")}</p>}
            {categories.isError && <p className="text-sm text-destructive">{categories.error?.message ?? t("acquisition.categories_unavailable")}</p>}
            <Button type="button" variant="outline" onClick={() => {
              if (sources.isError) void sources.refetch();
              if (categories.isError) void categories.refetch();
            }}>{tr("common:actions.retry")}</Button>
          </div>
        ) : loading ? (
          <p role="status" className="text-sm text-muted-foreground">{t("acquisition.loading")}</p>
        ) : !sources.data?.length ? (
          <p className="text-sm text-muted-foreground">{t("acquisition.no_line")}</p>
        ) : (
          <form className="grid gap-4" onSubmit={event => {
            event.preventDefault();
            if (!line || !category || date < line.invoice_date || create.isPending) return;
            create.mutate({ _line: line.line_id, _category: category.id, _in_service_date: date, _per_unit: perUnit }, {
              onSuccess: ({ asset_code, assets }) => {
                const count = assets?.length ?? 1;
                toast.success(count > 1
                  ? tr("assets:acquisition.created_several", { total: count, first: asset_code, last: assets![count - 1].asset_code })
                  : tr("assets:acquisition.created_single", { code: asset_code }));
                setOpen(false);
              },
            });
          }}>
            <div className="grid gap-2">
              <Label htmlFor={`${id}-source`}>{t("acquisition.invoice_line")}</Label>
              <select id={`${id}-source`} className={selectClass} value={line?.line_id ?? ""} required disabled={create.isPending}
                onChange={event => {
                  setChoice({ tenantId: sources.tenantId, lineId: event.target.value, categoryId: "", date: "", split: "" });
                  create.reset();
                }}>
                <option value="">{t("acquisition.select_line")}</option>
                {sources.data.map(row => (
                  <option key={row.line_id} value={row.line_id}>
                    {t("acquisition.line_option", { invoice: row.invoice_number, supplier: row.supplier_name, line: row.line_no, description: row.description })}
                  </option>
                ))}
              </select>
            </div>
            {line && (
              <>
                <dl className="grid grid-cols-2 gap-3 rounded-md border p-3 text-sm">
                  <div><dt className="text-muted-foreground">{t("acquisition.cost")}</dt><dd className="font-medium">{formatNumber(Number(line.acquisition_cost), { maximumFractionDigits: 2 })} {line.currency}</dd></div>
                  <div><dt className="text-muted-foreground">{t("acquisition.date")}</dt><dd>{formatDate(line.invoice_date)}</dd></div>
                  <div><dt className="text-muted-foreground">{t("acquisition.account")}</dt><dd>{line.account_code}</dd></div>
                  <div><dt className="text-muted-foreground">{t("acquisition.line_quantity")}</dt><dd>{formatNumber(Number(line.quantity), { maximumFractionDigits: 4 })}</dd></div>
                </dl>
                {reclassed > 0 && (
                  <p className="text-sm text-muted-foreground">
                    {t("acquisition.reclassification", { amount: formatNumber(reclassed, { maximumFractionDigits: 2 }), currency: line.currency, account: line.account_code })}
                  </p>
                )}
                {splittable && (
                  <fieldset className="grid gap-2">
                    <legend className="mb-1 text-sm font-medium">{t("acquisition.records_to_create")}</legend>
                    <label className="flex items-start gap-2 text-sm">
                      <input type="radio" name={`${id}-split`} className="mt-1" checked={perUnit} disabled={create.isPending}
                        onChange={() => { setChoice(current => ({ ...current, split: "unit" })); create.reset(); }} />
                      <span>{t("acquisition.per_unit", { quantity: formatNumber(quantity),
                        amount: formatNumber(Math.round(Number(line.acquisition_cost) / quantity * 100) / 100, { maximumFractionDigits: 2 }), currency: line.currency })}</span>
                    </label>
                    <label className="flex items-start gap-2 text-sm">
                      <input type="radio" name={`${id}-split`} className="mt-1" checked={!perUnit} disabled={create.isPending}
                        onChange={() => { setChoice(current => ({ ...current, split: "line" })); create.reset(); }} />
                      <span>{t("acquisition.single")}</span>
                    </label>
                  </fieldset>
                )}
                {matchingCategories.length === 0 ? (
                  <p className="text-sm text-destructive" role="alert">{t("acquisition.configure_category", { account: line.account_code })}</p>
                ) : (
                  <div className="grid gap-2">
                    <Label htmlFor={`${id}-category`}>{t("acquisition.category")}</Label>
                    <select id={`${id}-category`} className={selectClass} required value={categoryId} disabled={create.isPending}
                      onChange={event => { setChoice(current => ({ ...current, categoryId: event.target.value })); create.reset(); }}>
                      <option value="">{t("acquisition.select_category")}</option>
                      {matchingCategories.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
                    </select>
                    {category && <p className="text-sm text-muted-foreground">
                      {category.depreciation_method === "declining_balance" ? t("acquisition.declining") : t("acquisition.straight_line")} · {t("acquisition.years", { years: category.useful_life_years })}
                    </p>}
                  </div>
                )}
                <div className="grid gap-2">
                  <Label htmlFor={`${id}-date`}>{t("acquisition.in_service_date")}</Label>
                  <Input id={`${id}-date`} type="date" min={line.invoice_date} value={date} required disabled={create.isPending}
                    onChange={event => { setChoice(current => ({ ...current, date: event.target.value })); create.reset(); }} />
                </div>
              </>
            )}
            {create.error && <p className="text-sm text-destructive" role="alert">{create.error.message}</p>}
            <DialogFooter>
              <DialogClose asChild><Button type="button" variant="outline" disabled={create.isPending}>{t("acquisition.close")}</Button></DialogClose>
              <Button type="submit" disabled={!line || !category || date < line.invoice_date || create.isPending}>
                {create.isPending ? t("acquisition.creating") : perUnit ? t("acquisition.create_several", { quantity: formatNumber(quantity) }) : t("acquisition.create_single")}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function AssetAcquisitionCancellation({ asset, onDone, disabled = false }: {
  asset: { id: string; source_ap_invoice_line_id?: string | null };
  onDone?: () => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation("assets");
  const id = useId();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const cancel = useCancelAssetAcquisition();
  if (!asset.source_ap_invoice_line_id) return null;

  return (
    <Dialog open={open} onOpenChange={next => {
      if (cancel.isPending) return;
      if (next) { setReason(""); cancel.reset(); }
      setOpen(next);
    }}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" disabled={disabled}>{t("acquisition.cancel_creation")}</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("acquisition.cancel_title")}</DialogTitle>
          <DialogDescription>{t("acquisition.cancel_description")}</DialogDescription>
        </DialogHeader>
        <form className="grid gap-4" onSubmit={event => {
          event.preventDefault();
          if (!reason.trim() || cancel.isPending) return;
          cancel.mutate({ _asset: asset.id, _reason: reason.trim() }, {
            onSuccess: () => {
              toast.success(tr("assets:acquisition.creation_cancelled"));
              setOpen(false);
              onDone?.();
            },
          });
        }}>
          <div className="grid gap-2">
            <Label htmlFor={id}>{t("acquisition.reason")}</Label>
            <Textarea id={id} value={reason} onChange={event => { setReason(event.target.value); cancel.reset(); }} required disabled={cancel.isPending} />
          </div>
          {cancel.error && <p className="text-sm text-destructive" role="alert">{cancel.error.message}</p>}
          <DialogFooter>
            <DialogClose asChild><Button type="button" variant="outline" disabled={cancel.isPending}>{t("acquisition.close")}</Button></DialogClose>
            <Button type="submit" variant="destructive" disabled={!reason.trim() || cancel.isPending}>
              {cancel.isPending ? t("acquisition.cancelling") : t("acquisition.confirm_cancel")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
