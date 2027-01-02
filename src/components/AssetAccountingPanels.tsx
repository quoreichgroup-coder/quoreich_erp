import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { AssetReadError } from "@/components/AssetReadError";
import { useMyAccess } from "@/hooks/use-my-access";
import { useTenantId } from "@/hooks/use-tenant";
import { useTreasuryAccountChoices } from "@/hooks/use-treasury-accounts";
import {
  useAssetAccounts, useAssetCategoriesV75, useAssetSettings, useAssetSaleSources, useDisposeAsset, useDisposeAssetFromInvoice, useSaveAssetCategory, useSaveAssetSettings, type AssetCategory, type AssetSettings,
} from "@/hooks/use-asset-accounting";
import { useTranslation } from "react-i18next";
import { localIsoDate, formatNumber, parseDecimalInput } from "@/lib/locale-format";

/*
 * Immobilisations (V75) : catégories (comptes 2x / 28x / 68x), paramètres de l'amortissement dégressif
 * et du prorata, sortie d'une immobilisation (cession ou mise au rebut) comptabilisée selon SYSCOHADA.
 */
const today = () => localIsoDate();

export function AssetDisposalForm({ asset, onDone }: { asset: { id: string; asset_code: string; status: string }; onDone?: () => void }) {
  const { t } = useTranslation("assets");
  const { data: access } = useMyAccess();
  const can = (access?.permissions ?? []).includes("assets.dispose");
  const dispose = useDisposeAsset();
  const { data: treasury = [] } = useTreasuryAccountChoices();
  const accounts = treasury.filter((a) => a.is_active);
  const [f, setF] = useState({ date: today(), type: "sale" as "sale" | "scrap", price: "", proceeds: "receivable" as "receivable" | "bank" | "invoice", notes: "", bankAccount: "", line: "" });
  const cashed = f.type === "sale" && f.proceeds === "bank";
  // Facture client déjà émise : sa date et son prix font la cession, rien n'est ressaisi.
  const invoiced = f.type === "sale" && f.proceeds === "invoice";
  const fromInvoice = useDisposeAssetFromInvoice();
  const sources = useAssetSaleSources(invoiced);
  const source = (sources.data ?? []).find((s) => s.line_id === f.line);
  if (!can || asset.status === "disposed") return null;
  // Saisie lue selon la langue : « 100,000 » vaut cent mille en anglais et cent en français.
  const price = f.type === "scrap" ? 0 : parseDecimalInput(f.price);
  return (
    <section aria-label={t("accounting.disposal_section")} className="border border-border rounded-md p-3 space-y-2 text-xs">
      <p className="font-medium">{t("accounting.disposal_title", { code: asset.asset_code })}</p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <div className="space-y-1"><Label className="text-xs" htmlFor="dsp-type">{t("accounting.type")}</Label>
          <select id="dsp-type" className="w-full h-8 rounded-md border border-input bg-background px-2 text-xs" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value as "sale" | "scrap" })}>
            <option value="sale">{t("accounting.type_sale")}</option><option value="scrap">{t("accounting.type_scrap")}</option></select></div>
        <div className="space-y-1"><Label className="text-xs" htmlFor="dsp-date">{t("accounting.exit_date")}</Label><Input id="dsp-date" type="date" className="h-8 text-xs" disabled={invoiced} value={invoiced ? source?.invoice_date ?? "" : f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></div>
        {f.type === "sale" && <>
          <div className="space-y-1"><Label className="text-xs" htmlFor="dsp-price">{t("accounting.sale_price")}</Label><Input id="dsp-price" inputMode="decimal" className="h-8 text-xs text-right" disabled={invoiced} value={invoiced ? (source ? formatNumber(Number(source.sale_price)) : "") : f.price} onChange={(e) => setF({ ...f, price: e.target.value })} /></div>
          <div className="space-y-1"><Label className="text-xs" htmlFor="dsp-proceeds">{t("accounting.proceeds")}</Label>
            <select id="dsp-proceeds" className="w-full h-8 rounded-md border border-input bg-background px-2 text-xs" value={f.proceeds} onChange={(e) => setF({ ...f, proceeds: e.target.value as "receivable" | "bank" | "invoice" })}>
              <option value="receivable">{t("accounting.proceeds_receivable")}</option><option value="bank">{t("accounting.proceeds_bank")}</option><option value="invoice">{t("accounting.proceeds_invoice")}</option></select></div>
          {invoiced && <div className="col-span-1 sm:col-span-2 space-y-1"><Label className="text-xs" htmlFor="dsp-invoice">{t("accounting.invoice_line")}</Label>
            <select id="dsp-invoice" className="w-full h-8 rounded-md border border-input bg-background px-2 text-xs" value={f.line} onChange={(e) => setF({ ...f, line: e.target.value })}>
              <option value="">{t("accounting.choose")}</option>{(sources.data ?? []).map((s) => <option key={s.line_id} value={s.line_id}>{s.invoice_number} · {s.customer_name} · {s.description}</option>)}</select>
            {sources.error && <p className="text-[11px] text-destructive" role="alert">{(sources.error as Error).message}</p>}
            {sources.data?.length === 0 && <p className="text-[11px] text-muted-foreground">{t("accounting.no_invoice_line")}</p>}</div>}
          {cashed && <div className="col-span-1 sm:col-span-2 space-y-1"><Label className="text-xs" htmlFor="dsp-bank">{t("accounting.bank_account")}</Label>
            <select id="dsp-bank" className="w-full h-8 rounded-md border border-input bg-background px-2 text-xs" value={f.bankAccount} onChange={(e) => setF({ ...f, bankAccount: e.target.value })}>
              <option value="">{t("accounting.choose")}</option>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>
            {accounts.length === 0 && <p className="text-[11px] text-muted-foreground">{t("accounting.no_bank_account")}</p>}</div>}
        </>}
        <div className="col-span-1 sm:col-span-2 space-y-1"><Label className="text-xs" htmlFor="dsp-notes">{t("accounting.notes")}</Label><Input id="dsp-notes" className="h-8 text-xs" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></div>
      </div>
      <p className="text-[11px] text-muted-foreground">{t("accounting.disposal_help")}</p>
      <Button size="sm" className="h-8 text-xs" disabled={dispose.isPending || fromInvoice.isPending || (invoiced ? !source : !f.date || (f.type === "sale" && !(price > 0)) || (cashed && !f.bankAccount))}
        onClick={() => f.proceeds === "invoice" && invoiced ? fromInvoice.mutate({ asset: asset.id, line: f.line, notes: f.notes }, { onSuccess: onDone })
          : dispose.mutate({ asset: asset.id, date: f.date, type: f.type, price, proceeds: f.proceeds === "bank" ? "bank" : "receivable", notes: f.notes, bankAccount: f.bankAccount }, { onSuccess: onDone })}>
        {f.type === "sale" ? t("accounting.post_sale") : t("accounting.post_scrap")}</Button>
    </section>
  );
}

export function AssetCategoriesPanel() {
  const { data: tenantId } = useTenantId();
  return <AssetCategoriesBody key={tenantId ?? "pending"} />;
}

function AssetCategoriesBody() {
  const { t } = useTranslation("assets");
  const { data: access } = useMyAccess();
  const canEdit = (access?.permissions ?? []).includes("assets.settings");
  const categoriesQuery = useAssetCategoriesV75();
  const accountsQuery = useAssetAccounts();
  const { data: categories = [] } = categoriesQuery;
  const { data: gl = [] } = accountsQuery;
  const save = useSaveAssetCategory();
  const [edit, setEdit] = useState<(Omit<AssetCategory, "id"> & { id?: string }) | null>(null);
  const label = (id: string | null) => { const g = gl.find((x) => x.id === id); return g ? `${g.code} — ${g.name}` : "—"; };
  const pick = (prefix: RegExp) => gl.filter((g) => prefix.test(g.code)).sort((a, b) => a.code.localeCompare(b.code));
  const usable = (id: string | null, prefix: RegExp) => gl.some(g => g.id === id && g.is_active && !g.is_header && prefix.test(g.code));
  const accountFields = [["gl_asset_account_id", t("accounting.asset_account"), /^2[0-7]/, t("accounting.asset_family")], ["gl_depreciation_account_id", t("accounting.depreciation_account"), /^28/, "28x"], ["gl_expense_account_id", t("accounting.expense_account"), /^68/, "68x"]] as const;
  if (categoriesQuery.isError) return <AssetReadError title={t("accounting.categories_unavailable")} query={categoriesQuery} />;
  if (accountsQuery.isError) return <AssetReadError title={t("accounting.accounts_unavailable")} query={accountsQuery} />;
  if (categoriesQuery.isLoading || accountsQuery.isLoading) return <Skeleton className="h-48" />;
  return (
    <Card className="border-border max-w-4xl">
      <CardHeader className="p-4 pb-2 flex flex-wrap flex-row items-center justify-between gap-2"><CardTitle className="text-sm">{t("accounting.categories_title")}</CardTitle>
        {canEdit && <Button size="sm" className="h-8 text-xs" onClick={() => setEdit({ name: "", depreciation_method: "straight_line", useful_life_years: 5, gl_asset_account_id: null, gl_depreciation_account_id: null, gl_expense_account_id: null })}>{t("accounting.new_category")}</Button>}</CardHeader>
      <CardContent className="p-4 pt-0 space-y-3 text-xs">
        <Table aria-label={t("accounting.categories_title")} className="w-full" data-testid="asset-categories" mobileColumns={[
          { label: t("accounting.col_category"), kind: "primary" }, { label: t("accounting.col_life") }, { label: t("accounting.col_asset"), wide: true },
          { label: t("accounting.col_depreciation"), wide: true }, { label: t("accounting.col_expense"), wide: true }, { label: t("accounting.col_actions"), kind: "actions" },
        ]}>
          <TableHeader><TableRow><TableHead>{t("accounting.col_category")}</TableHead><TableHead>{t("accounting.col_life")}</TableHead><TableHead>{t("accounting.col_asset")}</TableHead><TableHead>{t("accounting.col_depreciation")}</TableHead><TableHead>{t("accounting.col_expense")}</TableHead><TableHead>{t("accounting.col_actions")}</TableHead></TableRow></TableHeader>
          <TableBody>{categories.map((c) => (
            <TableRow key={c.id} data-testid="asset-category-row"><TableCell className="font-medium">{c.name}</TableCell>
              <TableCell>{c.useful_life_years == null ? "—" : t("accounting.years", { n: c.useful_life_years })}</TableCell>
              <TableCell>{label(c.gl_asset_account_id)}</TableCell><TableCell>{label(c.gl_depreciation_account_id)}</TableCell><TableCell>{label(c.gl_expense_account_id)}</TableCell>
              <TableCell className="text-right">{canEdit && <Button size="sm" variant="ghost" className="text-xs" onClick={() => setEdit(c)}>{t("accounting.edit")}</Button>}</TableCell></TableRow>))}
            {categories.length === 0 && <TableRow><TableCell colSpan={6} className="p-3 text-center text-muted-foreground">{t("accounting.no_category")}</TableCell></TableRow>}</TableBody>
        </Table>
        {edit && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 border border-border rounded-md p-3 [&>div]:min-w-0">
            <div className="space-y-1"><Label className="text-xs" htmlFor="cat-name">{t("accounting.name")}</Label><Input id="cat-name" className="h-8 text-xs" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></div>
            <div className="space-y-1"><Label className="text-xs" htmlFor="cat-method">{t("accounting.method")}</Label>
              <select id="cat-method" className="w-full h-8 rounded-md border border-input bg-background px-2 text-xs" value={edit.depreciation_method} onChange={(e) => setEdit({ ...edit, depreciation_method: e.target.value })}>
                <option value="straight_line">{t("accounting.straight_line")}</option><option value="declining_balance">{t("accounting.declining")}</option></select></div>
            <div className="space-y-1"><Label className="text-xs" htmlFor="cat-life">{t("accounting.life")}</Label>
              <Input id="cat-life" type="number" min="1" step="1" required className="h-8 text-xs" value={edit.useful_life_years ?? ""}
                onChange={(e) => setEdit({ ...edit, useful_life_years: e.target.value === "" ? null : Number(e.target.value) })} /></div>
            {accountFields.map(([k, l, re, family]) => (
              <div key={k} className="min-w-0 space-y-1"><Label className="text-xs" htmlFor={`cat-${k}`}>{l}</Label>
                <select id={`cat-${k}`} aria-describedby={`cat-${k}-help`} className="w-full min-w-0 max-w-full h-9 rounded-md border border-input bg-background px-2 text-xs" value={edit[k] ?? ""} onChange={(e) => setEdit({ ...edit, [k]: e.target.value || null })}>
                  <option value="">{t("accounting.choose")}</option>{pick(re).map((g) => <option key={g.id} value={g.id} disabled={!g.is_active || g.is_header}>{g.code} — {g.name}{g.is_header ? ` (${t("accounting.grouping")})` : !g.is_active ? ` (${t("accounting.inactive")})` : ""}</option>)}</select>
                <p id={`cat-${k}-help`} className="text-muted-foreground">{pick(re).some(g => g.is_active && !g.is_header) ? t("accounting.accounts_active") : t("accounting.accounts_none", { family })}</p>
              </div>))}
            <p className="col-span-1 sm:col-span-2 text-muted-foreground">{t("accounting.grouping_note")} <a className="text-primary underline underline-offset-2" href="/journal/charts?tab=import">{t("accounting.import_link")}</a> {t("accounting.or")} <a className="text-primary underline underline-offset-2" href="/journal/master-data">{t("accounting.view_link")}</a>.</p>
            <div className="col-span-1 sm:col-span-2 flex flex-wrap gap-2"><Button size="sm" className="h-auto min-h-9 whitespace-normal text-xs" disabled={!edit.name.trim() || !Number.isInteger(edit.useful_life_years) || !(Number(edit.useful_life_years) > 0) || !usable(edit.gl_asset_account_id, /^2[0-7]/) || !usable(edit.gl_depreciation_account_id, /^28/) || !usable(edit.gl_expense_account_id, /^68/) || save.isPending}
              onClick={() => save.mutate(edit, { onSuccess: () => setEdit(null) })}>{t("accounting.save_category")}</Button>
              <Button size="sm" variant="outline" className="h-8 text-xs" onClick={() => setEdit(null)}>{t("common:actions.cancel")}</Button></div>
          </div>
        )}
        {!canEdit && <p className="text-[11px] text-muted-foreground">{t("accounting.read_only")}</p>}
      </CardContent>
    </Card>
  );
}

export function AssetSettingsCard() {
  const { data: tenantId } = useTenantId();
  return <AssetSettingsBody key={tenantId ?? "pending"} />;
}

function AssetSettingsBody() {
  const { t } = useTranslation("assets");
  const { data: access } = useMyAccess();
  const canEdit = (access?.permissions ?? []).includes("assets.settings");
  const settingsQuery = useAssetSettings();
  const { data } = settingsQuery;
  const save = useSaveAssetSettings();
  const [f, setF] = useState<AssetSettings | null>(null);
  const v = f ?? data;
  if (settingsQuery.isError) return <AssetReadError title={t("accounting.settings_unavailable")} query={settingsQuery} />;
  if (settingsQuery.isLoading) return <Skeleton className="h-48" />;
  if (!v) return null;
  return (
    <Card className="border-border max-w-2xl">
      <CardHeader className="p-4 pb-2"><CardTitle className="text-sm">{t("accounting.settings_title")}</CardTitle></CardHeader>
      <CardContent className="p-4 pt-0 space-y-3 text-xs">
        <label className="flex items-center gap-2"><Switch aria-label={t("accounting.prorata_label")} checked={v.first_month_prorata} disabled={!canEdit} onCheckedChange={(x) => setF({ ...v, first_month_prorata: x })} />
          {t("accounting.prorata_text")}</label>
        <p className="text-muted-foreground">{t("accounting.coef_note")}</p>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          {([["declining_coef_short", t("accounting.coef_short")], ["declining_coef_mid", t("accounting.coef_mid")], ["declining_coef_long", t("accounting.coef_long")]] as const).map(([k, l]) => (
            <div key={k} className="space-y-1"><Label className="text-xs" htmlFor={`as-${k}`}>{l}</Label>
              <Input id={`as-${k}`} type="number" step="0.25" min="1" className="h-8 text-xs" value={v[k]} disabled={!canEdit} onChange={(e) => setF({ ...v, [k]: Number(e.target.value) })} /></div>))}
        </div>
        <p className="text-muted-foreground">{t("accounting.rules_note")}</p>
        <div className="space-y-1 border-t border-border pt-3"><Label className="text-xs" htmlFor="as-close-control">{t("accounting.close_control")}</Label>
          <select id="as-close-control" className="w-full sm:w-80 h-8 rounded-md border border-input bg-background px-2 text-xs" disabled={!canEdit}
            value={v.depreciation_close_control} onChange={(e) => setF({ ...v, depreciation_close_control: e.target.value as AssetSettings["depreciation_close_control"] })}>
            <option value="off">{t("accounting.close_off")}</option><option value="info">{t("accounting.close_info")}</option>
            <option value="warning">{t("accounting.close_warning")}</option><option value="block">{t("accounting.close_block")}</option></select>
          <p className="text-muted-foreground">{t("accounting.close_note")}</p></div>
        <label className="flex items-center gap-2"><Switch aria-label={t("accounting.reserve_label")} checked={v.reserve_gl_accounts} disabled={!canEdit} onCheckedChange={(x) => setF({ ...v, reserve_gl_accounts: x })} />
          {t("accounting.reserve_text")}</label>
        <p className="text-muted-foreground">{t("accounting.reserve_note")}</p>
        {canEdit && <Button size="sm" className="h-8 text-xs" disabled={!f || save.isPending} onClick={() => save.mutate(v, { onSuccess: () => setF(null) })}>{t("common:actions.save")}</Button>}
      </CardContent>
    </Card>
  );
}
