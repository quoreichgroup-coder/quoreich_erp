import { PageHeader } from "@/components/PageHeader";
import { Table } from "@/components/ui/table";
import { useState } from "react";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { StatusBadge } from "@/components/StatusBadge";
import { ExportButtons } from "@/components/ExportButtons";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Loader2, Plus } from "lucide-react";
import { useMyAccess } from "@/hooks/use-my-access";
import { useGlAccountOptions } from "@/hooks/use-accounting-setup";
import { useTaxCodes } from "@/hooks/use-tax-codes";
import { useGLAccounts } from "@/hooks/use-gl-data";
import { RATE_UNIT, useExpenseCategories, useExpenseRates, useSaveExpenseCategory, useSaveExpenseRate, type ExpenseCategory, type ExpenseRate } from "@/hooks/use-expenses";
import { normalizeSetCode } from "@/lib/account-sets";
import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";
import { formatNumber } from "@/lib/locale-format";

/*
 * Notes de frais → Données de base : catégories de frais de la société (compte de charge, code TVA
 * par défaut, seuil du justificatif, plafond par dépense). Aucune catégorie n'est pré-remplie ; une
 * catégorie utilisée se désactive, elle ne se supprime pas.
 */
const fmt = (n: number | null) => (n == null ? "—" : formatNumber(n, { maximumFractionDigits: 3 }));
const num = (s: string) => (s.trim() === "" ? null : Number(s.replace(/\s/g, "").replace(",", ".")));

function CategoryDialog({ category, onClose }: { category: ExpenseCategory | null; onClose: () => void }) {
  useTranslation("expenses");
  // Comptes imputables seulement : ni regroupement, ni bloqués (la base les refuse à la comptabilisation).
  const { data: gl = [] } = useGLAccounts();
  const { data: taxes = [] } = useTaxCodes();
  const save = useSaveExpenseCategory();
  const [f, setF] = useState({
    code: category?.code ?? "", name: category?.name ?? "", gl_account_id: category?.gl_account_id ?? "", default_tax_code_id: category?.default_tax_code_id ?? "",
    receipt: category?.receipt_required_above == null ? "" : String(category.receipt_required_above), max: category?.max_amount_per_line == null ? "" : String(category.max_amount_per_line),
    is_active: category?.is_active ?? true,
  });
  const code = normalizeSetCode(f.code);
  const charges = (gl as any[]).filter((a) => a.id === f.gl_account_id
    || (a.is_active && a.account_type === "expense" && !a.is_header && a.posting_mode !== "blocked"));
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="text-sm">{category ? tr("expenses:master_data.cat_title_edit", { code: category.code }) : tr("expenses:master_data.cat_title_new")}</DialogTitle>
          <DialogDescription className="text-xs">{tr("expenses:master_data.cat_desc")}</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1"><label htmlFor="cat-code" className="text-xs font-medium">{tr("expenses:master_data.code_required")}</label>
            <Input id="cat-code" className="h-8 text-xs" value={f.code} disabled={!!category} onChange={(e) => setF({ ...f, code: e.target.value })} placeholder="DEPL" /></div>
          <div className="space-y-1"><label htmlFor="cat-name" className="text-xs font-medium">{tr("expenses:master_data.name_required")}</label>
            <Input id="cat-name" className="h-8 text-xs" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder={tr("expenses:master_data.name_placeholder")} /></div>
          <div className="space-y-1 col-span-1 sm:col-span-2"><label htmlFor="cat-account" className="text-xs font-medium">{tr("expenses:master_data.account_required")}</label>
            <select id="cat-account" className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs" value={f.gl_account_id} onChange={(e) => setF({ ...f, gl_account_id: e.target.value })}>
              <option value="">{tr("expenses:shared.choose")}</option>{charges.map((a) => <option key={a.id} value={a.id}>{a.code} — {a.name}</option>)}</select></div>
          <div className="space-y-1 col-span-1 sm:col-span-2"><label htmlFor="cat-tax" className="text-xs font-medium">{tr("expenses:master_data.default_tax")}</label>
            <select id="cat-tax" className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs" value={f.default_tax_code_id} onChange={(e) => setF({ ...f, default_tax_code_id: e.target.value })}>
              <option value="">{tr("expenses:master_data.no_recoverable_vat")}</option>{taxes.filter((t) => t.active).map((t) => <option key={t.id} value={t.id}>{t.code} — {t.name} ({t.rate} %)</option>)}</select></div>
          <div className="space-y-1"><label htmlFor="cat-receipt" className="text-xs font-medium">{tr("expenses:master_data.receipt_from")}</label>
            <Input id="cat-receipt" inputMode="decimal" className="h-8 text-xs" value={f.receipt} placeholder={tr("expenses:master_data.receipt_placeholder")} onChange={(e) => setF({ ...f, receipt: e.target.value })} /></div>
          <div className="space-y-1"><label htmlFor="cat-max" className="text-xs font-medium">{tr("expenses:master_data.cap_per_expense")}</label>
            <Input id="cat-max" inputMode="decimal" className="h-8 text-xs" value={f.max} placeholder={tr("expenses:shared.empty_none")} onChange={(e) => setF({ ...f, max: e.target.value })} /></div>
          <label className="flex items-center gap-2 text-xs min-h-11"><input type="checkbox" checked={f.is_active} onChange={(e) => setF({ ...f, is_active: e.target.checked })} /> {tr("expenses:shared.active")}</label>
        </div>
        {f.code && !code && <p className="text-xs text-destructive">{tr("expenses:master_data.code_invalid")}</p>}
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={onClose}>{tr("expenses:shared.cancel")}</Button>
          <Button size="sm" disabled={!code || !f.name.trim() || !f.gl_account_id || save.isPending}
            onClick={() => save.mutate({ id: category?.id, code: code!, name: f.name.trim(), gl_account_id: f.gl_account_id, default_tax_code_id: f.default_tax_code_id || null,
              receipt_required_above: num(f.receipt), max_amount_per_line: num(f.max), is_active: f.is_active }, { onSuccess: onClose })}>{tr("expenses:shared.save")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Barèmes de la société (indemnités kilométriques, per diem) : taux par unité, catégorie (compte), validité. Aucun barème légal pré-rempli. */
function RatesPanel({ can }: { can: boolean }) {
  useTranslation("expenses");
  const { data: rates = [] } = useExpenseRates();
  const { data: categories = [] } = useExpenseCategories();
  const save = useSaveExpenseRate();
  const [f, setF] = useState({ kind: "mileage" as ExpenseRate["kind"], code: "", name: "", unit: "km" as ExpenseRate["unit"], rate: "", category_id: "", valid_from: "", valid_to: "" });
  const code = normalizeSetCode(f.code);
  const cat = new Map(categories.map((c) => [c.id, c]));
  return (
    <section className="bg-card border border-border rounded-lg p-4 space-y-3" data-testid="expense-rates">
      <div><h2 className="text-sm font-semibold">{tr("expenses:master_data.rates_title")}</h2>
        <p className="text-xs text-muted-foreground">{tr("expenses:master_data.rates_desc")}</p></div>
      <Table aria-label={tr("expenses:master_data.rates_aria")} className="w-full text-xs min-w-[40rem]">
        <thead><tr className="text-muted-foreground"><th className="text-left">{tr("expenses:shared.code")}</th><th className="text-left">{tr("expenses:master_data.name")}</th><th className="text-left">{tr("expenses:shared.type")}</th><th className="text-right">{tr("expenses:master_data.rate")}</th>
          <th className="text-left pl-3">{tr("expenses:shared.category")}</th><th className="text-left">{tr("expenses:master_data.validity")}</th><th className="text-left">{tr("expenses:shared.state")}</th><th /></tr></thead>
        <tbody>
          {rates.length === 0 && <tr><td colSpan={8} className="py-2 text-muted-foreground">{tr("expenses:master_data.no_rate")}</td></tr>}
          {rates.map((r) => (
            <tr key={r.id} className="border-t border-border/50" data-testid="expense-rate-row">
              <td className="py-1 font-mono">{r.code}</td><td>{r.name}</td><td>{r.kind === "mileage" ? tr("expenses:master_data.kind_mileage") : tr("expenses:master_data.kind_per_diem")}</td>
              <td className="text-right tabular-nums">{formatNumber(r.rate, { maximumFractionDigits: 3 })} / {RATE_UNIT[r.unit]}</td><td className="pl-3">{cat.get(r.category_id)?.name ?? "—"}</td>
              <td>{r.valid_from ?? "—"} → {r.valid_to ?? "—"}</td>
              <td><StatusBadge status={r.is_active ? "success" : "neutral"} label={r.is_active ? tr("expenses:shared.active") : tr("expenses:master_data.inactive_m")} /></td>
              <td className="text-right">{can && <Button size="sm" variant="ghost" className="h-6 text-[10px]" disabled={save.isPending}
                onClick={() => save.mutate({ ...r, is_active: !r.is_active })}>{r.is_active ? tr("expenses:master_data.deactivate") : tr("expenses:master_data.activate")}</Button>}</td>
            </tr>
          ))}
        </tbody>
      </Table>
      {can && (
        <div className="flex flex-wrap items-end gap-2 border-t border-border pt-3">
          <div className="space-y-1"><label htmlFor="rate-kind" className="text-[11px] text-muted-foreground">{tr("expenses:shared.type")}</label>
            <select id="rate-kind" className="h-8 rounded-md border border-input bg-background px-2 text-xs" value={f.kind}
              onChange={(e) => setF({ ...f, kind: e.target.value as ExpenseRate["kind"], unit: e.target.value === "mileage" ? "km" : "day" })}>
              <option value="mileage">{tr("expenses:master_data.kind_mileage")}</option><option value="per_diem">{tr("expenses:master_data.kind_per_diem")}</option></select></div>
          <div className="space-y-1"><label htmlFor="rate-code" className="text-[11px] text-muted-foreground">{tr("expenses:shared.code")}</label>
            <Input id="rate-code" className="h-8 w-28 text-xs max-w-full" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} placeholder="KM-VP" /></div>
          <div className="space-y-1"><label htmlFor="rate-name" className="text-[11px] text-muted-foreground">{tr("expenses:master_data.name")}</label>
            <Input id="rate-name" className="h-8 w-48 text-xs max-w-full" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
          <div className="space-y-1"><label htmlFor="rate-unit" className="text-[11px] text-muted-foreground">{tr("expenses:master_data.unit")}</label>
            <select id="rate-unit" className="h-8 rounded-md border border-input bg-background px-2 text-xs" value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value as ExpenseRate["unit"] })}>
              {(f.kind === "mileage" ? ["km"] : ["day", "night", "meal"]).map((u) => <option key={u} value={u}>{RATE_UNIT[u as ExpenseRate["unit"]]}</option>)}</select></div>
          <div className="space-y-1"><label htmlFor="rate-value" className="text-[11px] text-muted-foreground">{tr("expenses:master_data.rate_per_unit")}</label>
            <Input id="rate-value" inputMode="decimal" className="h-8 w-24 text-xs text-right max-w-full" value={f.rate} onChange={(e) => setF({ ...f, rate: e.target.value })} /></div>
          <div className="space-y-1"><label htmlFor="rate-cat" className="text-[11px] text-muted-foreground">{tr("expenses:master_data.category_account")}</label>
            <select id="rate-cat" className="h-8 rounded-md border border-input bg-background px-2 text-xs w-44 max-w-full" value={f.category_id} onChange={(e) => setF({ ...f, category_id: e.target.value })}>
              <option value="">—</option>{categories.filter((c) => c.is_active).map((c) => <option key={c.id} value={c.id}>{c.code} — {c.name}</option>)}</select></div>
          <div className="space-y-1"><label htmlFor="rate-from" className="text-[11px] text-muted-foreground">{tr("expenses:master_data.valid_from")}</label>
            <Input id="rate-from" type="date" className="h-8 w-36 text-xs max-w-full" value={f.valid_from} onChange={(e) => setF({ ...f, valid_from: e.target.value })} /></div>
          <Button size="sm" className="h-8 text-xs gap-1" disabled={!code || !f.name.trim() || !(Number(f.rate.replace(",", ".")) > 0) || !f.category_id || save.isPending}
            onClick={() => save.mutate({ kind: f.kind, code: code!, name: f.name.trim(), unit: f.unit, rate: Number(f.rate.replace(/\s/g, "").replace(",", ".")), category_id: f.category_id,
              valid_from: f.valid_from || null, valid_to: f.valid_to || null }, { onSuccess: () => setF({ ...f, code: "", name: "", rate: "" }) })}><Plus className="w-3.5 h-3.5" /> {tr("expenses:master_data.add_rate")}</Button>
        </div>
      )}
    </section>
  );
}

export default function ExpenseMasterData() {
  useTranslation("expenses");
  const { data: categories = [], isLoading } = useExpenseCategories();
  const accounts = useGlAccountOptions();
  const { data: taxes = [] } = useTaxCodes();
  const { data: access } = useMyAccess();
  const can = (access?.permissions ?? []).includes("expenses.settings");
  const [open, setOpen] = useState<ExpenseCategory | null | "new">(null);
  const acc = new Map((accounts.data ?? []).map((a) => [a.id, a]));
  const tax = new Map(taxes.map((t) => [t.id, t]));
  return (
    <PageShell>
      <Breadcrumb items={[{ label: tr("expenses:shared.purchases") }, { label: tr("expenses:shared.module"), href: "/expenses" }, { label: tr("expenses:master_data.breadcrumb") }]} />
      <GuidanceBanner title={tr("expenses:master_data.guidance_title")} description={tr("expenses:master_data.guidance_desc")} />
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <PageHeader title={<span className="inline-flex flex-wrap items-center gap-2">{tr("expenses:master_data.title")}</span>} />
        <div className="flex gap-2 flex-wrap">
          <ExportButtons label={tr("expenses:master_data.export_categories")} rows={categories.map((c) => ({ code: c.code, libelle: c.name, compte: acc.get(c.gl_account_id)?.code ?? "", tva: c.default_tax_code_id ? tax.get(c.default_tax_code_id)?.code ?? "" : "",
            justificatif: c.receipt_required_above ?? "", plafond: c.max_amount_per_line ?? "", active: c.is_active ? tr("expenses:master_data.yes") : tr("expenses:master_data.no") }))}
            columns={[{ key: "code", header: tr("expenses:shared.code") }, { key: "libelle", header: tr("expenses:master_data.name") }, { key: "compte", header: tr("expenses:master_data.col_account") }, { key: "tva", header: tr("expenses:shared.vat_code") },
              { key: "justificatif", header: tr("expenses:master_data.col_receipt_from") }, { key: "plafond", header: tr("expenses:master_data.cap_per_expense") }, { key: "active", header: tr("expenses:shared.active") }]} filename="categories-de-frais" />
          {can && <Button size="sm" className="gap-1.5" onClick={() => setOpen("new")}><Plus className="w-3.5 h-3.5" /> {tr("expenses:master_data.new_category")}</Button>}
        </div>
      </div>
      <div className="card-elevated overflow-x-auto">
        {isLoading ? <div className="flex justify-center py-10"><Loader2 className="w-5 h-5 animate-spin" /></div> : (
          <Table aria-label={tr("expenses:master_data.guidance_title")} className="w-full text-xs min-w-[40rem]" data-testid="expense-categories">
            <thead><tr className="bg-muted/30 text-muted-foreground"><th className="text-left p-2">{tr("expenses:shared.code")}</th><th className="text-left">{tr("expenses:master_data.name")}</th><th className="text-left">{tr("expenses:master_data.charge_account")}</th>
              <th className="text-left">{tr("expenses:shared.vat_code")}</th><th className="text-right">{tr("expenses:master_data.receipt_from_short")}</th><th className="text-right">{tr("expenses:master_data.cap")}</th><th className="text-left pl-3">{tr("expenses:shared.state")}</th></tr></thead>
            <tbody>
              {categories.length === 0 && <tr><td colSpan={7} className="p-6 text-center text-muted-foreground">{tr("expenses:master_data.none")}</td></tr>}
              {categories.map((c) => (
                <tr key={c.id} data-testid="expense-category-row" className={`border-t border-border/50 ${can ? "cursor-pointer hover:bg-muted/30" : ""}`} onClick={() => can && setOpen(c)}>
                  <td className="p-2 font-mono">{can ? <Button type="button" variant="link" size="sm" className="h-auto justify-start whitespace-normal p-0 text-left" onClick={(event) => { event.stopPropagation(); if (can) setOpen(c); }}>{c.code}</Button> : <>{c.code}</>}</td><td>{c.name}</td>
                  <td>{acc.get(c.gl_account_id) ? `${acc.get(c.gl_account_id)!.code} — ${acc.get(c.gl_account_id)!.name}` : "—"}</td>
                  <td>{c.default_tax_code_id ? tax.get(c.default_tax_code_id)?.code ?? "—" : "—"}</td>
                  <td className="text-right tabular-nums">{fmt(c.receipt_required_above)}</td><td className="text-right tabular-nums">{fmt(c.max_amount_per_line)}</td>
                  <td className="pl-3"><StatusBadge status={c.is_active ? "success" : "neutral"} label={c.is_active ? tr("expenses:master_data.active_f") : tr("expenses:master_data.inactive_f")} /></td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </div>
      <RatesPanel can={can} />
      {open && <CategoryDialog category={open === "new" ? null : open} onClose={() => setOpen(null)} />}
    </PageShell>
  );
}
