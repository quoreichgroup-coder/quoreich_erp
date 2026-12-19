import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useMyAccess } from "@/hooks/use-my-access";
import { useWarehouses } from "@/hooks/use-inventory-data";
import { useSaveSite, useSites, useStockBySite, type Site } from "@/hooks/use-sites";
import { formatInventoryNumber as fmt } from "@/lib/inventory-print";

/*
 * Stocks → Données de base → Sites (V372, ST-31 ; SAP : division → magasin). Un site regroupe des dépôts ;
 * le tableau donne, par site, les dépôts rattachés, les articles en stock et la valeur au coût moyen.
 */
type Form = { id?: string; code: string; name: string; country: string; city: string; address: string; active: boolean };
const empty: Form = { code: "", name: "", country: "", city: "", address: "", active: true };

export function SitesPanel() {
  const { t } = useTranslation("common", { keyPrefix: "inventorySites" });
  const sites = useSites();
  const warehouses = useWarehouses();
  const stock = useStockBySite();
  const save = useSaveSite();
  const { data: access } = useMyAccess();
  const canEdit = access?.permissions.includes("inventory.settings") ?? false;
  const [form, setForm] = useState<Form | null>(null);

  const summary = (siteId: string | null) => {
    const rows = (stock.data ?? []).filter((r) => r.site_id === siteId);
    return {
      depots: (warehouses.data ?? []).filter((w) => (w.site_id ?? null) === siteId).length,
      items: rows.length,
      value: rows.reduce((sum, r) => sum + Number(r.value), 0),
    };
  };
  const unassigned = summary(null);
  const edit = (site: Site) => setForm({ id: site.id, code: site.code, name: site.name, country: site.country ?? "",
    city: site.city ?? "", address: site.address ?? "", active: site.active });
  const submit = () => {
    if (!form) return;
    const values = { code: form.code.trim().toUpperCase(), name: form.name.trim(), country: form.country.trim().toUpperCase() || null,
      city: form.city.trim() || null, address: form.address.trim() || null, active: form.active };
    save.mutate(form.id ? { id: form.id, ...values } : values, { onSuccess: () => setForm(null) });
  };
  const field = (key: "code" | "name" | "country" | "city" | "address", required = false) =>
    <div className="min-w-0 space-y-1"><Label htmlFor={`site-${key}`}>{t(key)}{required ? " *" : ""}</Label>
      <Input id={`site-${key}`} value={form?.[key] ?? ""} maxLength={key === "country" ? 2 : key === "code" ? 10 : undefined}
        disabled={key === "code" && !!form?.id} onChange={(e) => setForm((f) => f && { ...f, [key]: e.target.value })} /></div>;

  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-sm text-muted-foreground">{t("hint")}</p>
      {canEdit && !form && <Button size="sm" onClick={() => setForm({ ...empty })}>{t("new")}</Button>}
    </div>
    {!canEdit && <p className="text-xs text-muted-foreground">{t("readOnly")}</p>}
    {form && <section aria-label={form.id ? t("edit") : t("new")} className="space-y-3 rounded-md border p-3">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {field("code", true)}{field("name", true)}{field("country")}{field("city")}{field("address")}
        {form.id && <div className="space-y-1"><Label htmlFor="site-active">{t("status")}</Label>
          <select id="site-active" className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
            value={form.active ? "active" : "inactive"} onChange={(e) => setForm((f) => f && { ...f, active: e.target.value === "active" })}>
            <option value="active">{t("active")}</option><option value="inactive">{t("inactive")}</option>
          </select></div>}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={submit} disabled={save.isPending || !form.code.trim() || !form.name.trim()}>{t("save")}</Button>
        <Button size="sm" variant="outline" onClick={() => setForm(null)}>{t("cancel")}</Button>
      </div>
    </section>}
    <div className="overflow-x-auto">
      <Table aria-label={t("title")}>
        <TableHeader><TableRow className="bg-muted/30">
          <TableHead>{t("code")}</TableHead><TableHead>{t("name")}</TableHead><TableHead>{t("place")}</TableHead>
          <TableHead className="text-right">{t("depots")}</TableHead><TableHead className="text-right">{t("items")}</TableHead>
          <TableHead className="text-right">{t("value")}</TableHead><TableHead>{t("status")}</TableHead>
        </TableRow></TableHeader>
        <TableBody>
          {sites.isSuccess && sites.data.length === 0 && <TableRow><TableCell colSpan={7} className="text-center text-muted-foreground">{t("none")}</TableCell></TableRow>}
          {(sites.data ?? []).map((site) => { const s = summary(site.id); return <TableRow key={site.id} data-testid="site-row">
            <TableCell>{canEdit ? <Button variant="link" size="sm" className="h-auto p-0" aria-label={t("open", { code: site.code })}
              onClick={() => edit(site)}>{site.code}</Button> : site.code}</TableCell>
            <TableCell className="font-medium">{site.name}</TableCell>
            <TableCell>{[site.city, site.country].filter(Boolean).join(", ") || "—"}</TableCell>
            <TableCell className="text-right tabular-nums">{s.depots}</TableCell>
            <TableCell className="text-right tabular-nums">{s.items}</TableCell>
            <TableCell className="text-right tabular-nums">{fmt(s.value)}</TableCell>
            <TableCell><Badge variant={site.active ? "default" : "secondary"}>{site.active ? t("active") : t("inactive")}</Badge></TableCell>
          </TableRow>; })}
          {(unassigned.depots > 0 || unassigned.items > 0) && (sites.data ?? []).length > 0 && <TableRow className="text-muted-foreground">
            <TableCell colSpan={3}>{t("unassigned")}</TableCell>
            <TableCell className="text-right tabular-nums">{unassigned.depots}</TableCell>
            <TableCell className="text-right tabular-nums">{unassigned.items}</TableCell>
            <TableCell className="text-right tabular-nums">{fmt(unassigned.value)}</TableCell><TableCell />
          </TableRow>}
        </TableBody>
      </Table>
    </div>
    {(sites.error || stock.error) && <p role="alert" className="text-sm text-destructive">{String((sites.error ?? stock.error as Error)?.message ?? "")}</p>}
  </div>;
}
