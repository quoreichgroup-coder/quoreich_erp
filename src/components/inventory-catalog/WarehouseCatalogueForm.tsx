import { useState, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { useCreateWarehouse, useUpdateWarehouse, type InventoryWarehouse } from "@/hooks/use-inventory-data";
import { useSites } from "@/hooks/use-sites";
import { CatalogueFormDialog, CatalogueInput, CatalogueSelect, changedFields } from "./CatalogueControls";

const kinds = ["standard", "consolidation", "transit"];
const purposes = ["stock", "equipment_custody"] as const;
const status = ["active", "inactive"];

export function WarehouseCatalogueForm({ warehouse, trigger, onClose, onSaved }: {
  warehouse?: InventoryWarehouse; trigger: RefObject<HTMLElement | null>; onClose: () => void; onSaved: () => void;
}) {
  const { t } = useTranslation("common", { keyPrefix: "inventoryCatalogue" });
  const { t: ts } = useTranslation("common", { keyPrefix: "inventorySites" });
  // V372 (ST-31) : seuls les sites actifs se proposent, plus le site actuel du dépôt s'il a été désactivé.
  const { data: sites = [] } = useSites();
  const [initial] = useState(() => ({
    code: warehouse?.code ?? "", name: warehouse?.name ?? "", address: warehouse?.address ?? "", kind: warehouse?.kind ?? "standard",
    status: warehouse?.status ?? "active", purpose: warehouse?.purpose ?? "stock", country: warehouse?.country ?? "", site_id: warehouse?.site_id ?? "",
  }));
  const [form, setForm] = useState(initial);
  const create = useCreateWarehouse();
  const update = useUpdateWarehouse();
  const mutation = warehouse ? update : create;
  const set = (field: keyof typeof form, value: string) => setForm((current) => ({ ...current, [field]: value }));
  const save = () => {
    const values = { ...form, code: form.code.trim(), name: form.name.trim(),
      address: form.address.trim() || null, country: form.country.trim().toUpperCase() || null, site_id: form.site_id || null };
    if (!warehouse) { create.mutate(values, { onSuccess: onSaved }); return; }
    const keys = changedFields(form, initial);
    if (!keys.length) { onClose(); return; }
    update.mutate({ id: warehouse.id, ...Object.fromEntries(keys.map((key) => [key, values[key as keyof typeof values]])) }, { onSuccess: onSaved });
  };
  return <CatalogueFormDialog title={warehouse ? t("editDepot") : t("newDepot")} description={t("depotFormHint")}
    trigger={trigger} pending={mutation.isPending} error={mutation.error} blocked={!form.code.trim() || !form.name.trim()} onClose={onClose} onSubmit={save}>
    {(["code", "name", "address", "country"] as const).map((field) => <CatalogueInput key={field} id={`depot-${field}`}
      label={t(field)} value={form[field]} required={field === "code" || field === "name"} maxLength={field === "country" ? 2 : undefined}
      onChange={(event) => set(field, event.target.value)} />)}
    {(sites.length > 0 || form.site_id) && <CatalogueSelect id="depot-site" label={ts("siteField")} value={form.site_id} blank={ts("noSite")}
      options={sites.filter((site) => site.active || site.id === form.site_id).map((site) => ({ value: site.id, label: `${site.code} — ${site.name}` }))}
      onChange={(value) => set("site_id", value)} />}
    <CatalogueSelect id="depot-kind" label={t("depotKind")} value={form.kind}
      options={kinds.map((value) => ({ value, label: t(`depotKindValue.${value}`) }))} onChange={(value) => set("kind", value)} />
    <CatalogueSelect id="depot-purpose" label={t("purpose")} value={form.purpose}
      options={purposes.map((value) => ({ value, label: t(`purposeValue.${value}`) }))}
      onChange={(value) => setForm((current) => ({ ...current, purpose: value === "equipment_custody" ? value : "stock" }))} />
    {form.kind !== "standard" && <p className="text-sm text-muted-foreground sm:col-span-2">{t("transitAccounting")}</p>}
    {warehouse && <CatalogueSelect id="depot-status" label={t("status")} value={form.status}
      options={status.map((value) => ({ value, label: t(value) }))} onChange={(value) => set("status", value)} />}
  </CatalogueFormDialog>;
}
