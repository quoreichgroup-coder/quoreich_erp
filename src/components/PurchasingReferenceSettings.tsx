import { useState } from "react";
import { useTranslation } from "react-i18next";
import { apiDelete, apiPatch, apiPost, isApiEnabled } from "@/api/client";
import { CountrySelect } from "@/components/ReferenceSelects";
import { LedgerList, quantity, text } from "@/components/ledger-grid";
import { UnsavedZone, useUnsavedZone } from "@/components/maintenance/common/unsaved";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { check, useImportData, useImportMutation } from "@/hooks/use-import-data";
import { useMyAccess } from "@/hooks/use-my-access";
import { useRfqSettings, useSaveRfqSettings } from "@/hooks/use-rfq";
import { fetchTenantId } from "@/hooks/use-tenant";
import { supabase } from "@/integrations/supabase/client";
import { appConfirm } from "@/lib/app-dialogs";
import { countryName } from "@/lib/countries";
import { formatNumber } from "@/lib/locale-format";

/* Référentiels des achats : règles des demandes de prix, types de frais d'approche, taux de douane par pays. */
const db = supabase as any;
const P = "/api/v1/procurement";
const FIELD = "h-11 w-full min-w-0 text-base sm:h-9 sm:text-sm";
const SELECT = `${FIELD} rounded-md border border-input bg-background px-3`;
const n = (v: string) => Number(v.replace(/\s/g, "").replace(",", "."));

function useCan(permission: string) {
  const { data } = useMyAccess();
  return (data?.permissions ?? []).includes(permission);
}

/* ─── Demandes de prix ─── */
function RfqForm({ settings, canEdit }: { settings: any; canEdit: boolean }) {
  const { t } = useTranslation(["procurement", "maintenance"]);
  const zone = useUnsavedZone();
  const save = useSaveRfqSettings();
  const [quotes, setQuotes] = useState(settings.min_quotes == null ? "" : String(settings.min_quotes));
  const [validity, setValidity] = useState(String(settings.default_validity_days ?? 30));
  const [second, setSecond] = useState(settings.award_second_person !== false);
  const whole = (v: string, max: number) => v.trim() !== "" && Number.isInteger(n(v)) && n(v) >= 1 && n(v) <= max;
  const error = (quotes.trim() !== "" && !whole(quotes, 10)) || !whole(validity, 365) ? t("rfq_settings.range") : null;
  return <Card className="max-w-2xl border-border" data-testid="rfq-settings"><CardHeader className="p-4 pb-2"><CardTitle className="text-sm">{t("rfq_settings.title")}</CardTitle></CardHeader>
    <CardContent className="space-y-3 p-4 pt-0">
      {!canEdit && <p className="text-xs text-muted-foreground">{t("controls.alerts_read_only", { right: "procurement.settings" })}</p>}
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5"><Label htmlFor="rfq-min-quotes" className="text-xs">{t("rfq_settings.min_quotes")}</Label>
          <Input id="rfq-min-quotes" inputMode="numeric" className={FIELD} disabled={!canEdit} value={quotes} onChange={(e) => setQuotes(e.target.value)} />
          <p className="text-xs text-muted-foreground">{t("rfq_settings.min_quotes_help")}</p></div>
        <div className="space-y-1.5"><Label htmlFor="rfq-default-validity" className="text-xs">{t("rfq_settings.validity")}</Label>
          <Input id="rfq-default-validity" inputMode="numeric" className={FIELD} disabled={!canEdit} value={validity} onChange={(e) => setValidity(e.target.value)} />
          <p className="text-xs text-muted-foreground">{t("rfq_settings.validity_help")}</p></div>
      </div>
      <div className="flex items-center justify-between gap-3 rounded border border-border p-3"><Label htmlFor="rfq-second" className="text-xs font-medium">{t("rfq_settings.second_person")}</Label>
        <Switch id="rfq-second" checked={second} disabled={!canEdit} onCheckedChange={setSecond} /></div>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      {canEdit && <Button size="sm" className="max-md:min-h-11" disabled={!!error || save.isPending} onClick={() => save.mutate({
        min_quotes: quotes.trim() ? n(quotes) : null, default_validity_days: n(validity), award_second_person: second }, { onSuccess: zone.saved })}>{t("common:actions.save")}</Button>}
    </CardContent></Card>;
}

export function RfqSettingsCard() {
  const settings = useRfqSettings();
  const canEdit = useCan("procurement.settings");
  if (!settings.isSuccess) return null;
  const s = settings.data ?? {};
  return <UnsavedZone className="block" version={[s.min_quotes, s.default_validity_days, s.award_second_person].join("|")}><RfqForm settings={s} canEdit={canEdit} /></UnsavedZone>;
}

/* ─── Types de frais d'approche ─── */
const BASES = ["value", "quantity", "weight", "volume", "duty"] as const;
const CATEGORIES = ["freight", "insurance", "customs_duty", "customs_fee", "transit", "handling", "other"] as const;

export function LandedCostTypesPanel() {
  const { t } = useTranslation("procurement");
  const canEdit = useCan("procurement.import");
  const types = useImportData<any[]>(["landed-cost-types"], `${P}/landed-cost-types`, () => db.from("landed_cost_types").select("*").order("code"));
  const [editing, setEditing] = useState<any | null>(null);
  const rows = types.data ?? [];
  return <section aria-label={t("cost_types.title")} className="space-y-2 border-t border-border pt-3" data-testid="landed-cost-types">
    <div className="flex flex-wrap items-center justify-between gap-2"><div><h3 className="text-sm font-semibold">{t("cost_types.title")}</h3><p className="text-xs text-muted-foreground">{t("cost_types.help")}</p></div>
      {canEdit && <Button size="sm" variant="outline" className="max-md:min-h-11" onClick={() => setEditing({})}>{t("cost_types.add")}</Button>}</div>
    <LedgerList<any> id="landed-cost-types" rows={rows} rowKey={(r) => r.id} rowTestId="cost-type-row" label={t("cost_types.title")} empty={types.isPending ? t("shared.loading") : t("cost_types.empty")}
      columns={[
        text("label", t("cost_types.label"), (r) => r.label, { kind: "primary", cellClassName: "font-medium" }),
        text("code", t("cost_types.code"), (r) => r.code),
        text("basis", t("cost_types.basis"), (r) => t(`cost_types.basis_${r.allocation_basis}`), { filter: "values" }),
        text("stock", t("cost_types.in_stock_cost"), (r) => t(r.capitalize ? "cost_types.yes" : "cost_types.no"), { filter: "values" }),
        text("active", t("cost_types.active"), (r) => t(r.is_active === false ? "cost_types.no" : "cost_types.yes"), { filter: "values" }),
        ...(canEdit ? [{ key: "actions", label: t("shared.actions"), kind: "actions" as const, pin: "end" as const, cell: (r: any) =>
          <Button size="sm" variant="ghost" className="max-md:min-h-11" aria-label={t("cost_types.edit_of", { label: r.label })} onClick={() => setEditing(r)}>{t("cost_types.edit")}</Button> }] : []),
      ]} />
    {editing && <CostTypeDialog row={editing} onClose={() => setEditing(null)} />}
  </section>;
}

function CostTypeDialog({ row, onClose }: { row: any; onClose: () => void }) {
  const { t } = useTranslation("procurement");
  const [f, setF] = useState({ code: row.code ?? "", label: row.label ?? "", category: row.category ?? "other", allocation_basis: row.allocation_basis ?? "value", capitalize: row.capitalize ?? true, is_active: row.is_active ?? true });
  const save = useImportMutation(async (_: void) => {
    const body = { ...f, code: f.code.trim().toUpperCase(), label: f.label.trim() };
    if (isApiEnabled()) return row.id ? apiPatch(`${P}/landed-cost-types/${row.id}`, body) : apiPost(`${P}/landed-cost-types`, body);
    const saved = await check<any[]>(row.id ? db.from("landed_cost_types").update(body).eq("id", row.id).select("id") : db.from("landed_cost_types").insert({ ...body, tenant_id: await fetchTenantId() }).select("id"));
    if (!saved?.length) throw new Error(t("cost_types.refused"));
  }, t("cost_types.saved"));
  const categories = [...new Set<string>([...CATEGORIES, f.category])];
  return <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}><DialogContent className="max-w-lg">
    <DialogHeader><DialogTitle>{t(row.id ? "cost_types.edit" : "cost_types.add")}</DialogTitle><DialogDescription>{t("cost_types.help")}</DialogDescription></DialogHeader>
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="space-y-1.5"><Label htmlFor="ct-label">{t("cost_types.label")}</Label><Input id="ct-label" className={FIELD} value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} /></div>
      <div className="space-y-1.5"><Label htmlFor="ct-code">{t("cost_types.code")}</Label><Input id="ct-code" className={`${FIELD} uppercase`} maxLength={20} disabled={!!row.id} value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} /></div>
      <div className="space-y-1.5"><Label htmlFor="ct-category">{t("cost_types.category")}</Label><select id="ct-category" className={SELECT} value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>
        {categories.map((c) => <option key={c} value={c}>{t(`cost_types.category_${c}`, { defaultValue: c })}</option>)}</select></div>
      <div className="space-y-1.5"><Label htmlFor="ct-basis">{t("cost_types.basis")}</Label><select id="ct-basis" className={SELECT} value={f.allocation_basis} onChange={(e) => setF({ ...f, allocation_basis: e.target.value })}>
        {BASES.map((b) => <option key={b} value={b}>{t(`cost_types.basis_${b}`)}</option>)}</select></div>
      <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={f.capitalize} onChange={(e) => setF({ ...f, capitalize: e.target.checked })} />{t("cost_types.in_stock_cost")}</label>
      <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={f.is_active} onChange={(e) => setF({ ...f, is_active: e.target.checked })} />{t("cost_types.active")}</label>
    </div>
    <DialogFooter><Button size="sm" variant="outline" onClick={onClose}>{t("common:actions.cancel")}</Button>
      <Button size="sm" disabled={!f.label.trim() || !f.code.trim() || save.isPending} onClick={() => save.mutate(undefined, { onSuccess: onClose })}>{t("common:actions.save")}</Button></DialogFooter>
  </DialogContent></Dialog>;
}

/* ─── Taux de douane ─── */
type Tariff = { id: string; tenant_id: string | null; country: string; code: string; label: string; tec_category: number | null; rate: number; base: "cif" | "cif_plus_duties"; capitalize: boolean; sort_order: number; is_validated: boolean; source: string | null };
const keyOf = (r: Tariff) => `${r.country}|${r.code}|${r.tec_category == null ? "" : Number(r.tec_category)}`;

/** Taux appliqués : une ligne de la société remplace la ligne de référence du même pays, code et catégorie. */
export function effectiveTariffs(rows: Tariff[]): Tariff[] {
  const own = new Set(rows.filter((r) => r.tenant_id).map(keyOf));
  return rows.filter((r) => r.tenant_id || !own.has(keyOf(r)));
}

export function CustomsTariffsPanel() {
  const { t } = useTranslation("procurement");
  const canEdit = useCan("procurement.import");
  const tariffs = useImportData<Tariff[]>(["customs-tariffs"], `${P}/customs-tariffs`, () => db.from("customs_tariffs").select("*").order("country").order("sort_order").order("code"));
  const [editing, setEditing] = useState<Partial<Tariff> | null>(null);
  const [country, setCountry] = useState("");
  const rows = effectiveTariffs(tariffs.data ?? []);
  const countries = [...new Set(rows.map((r) => r.country))];
  const shown = rows.filter((r) => !country || r.country === country);
  const remove = useImportMutation(async (id: string) => isApiEnabled() ? apiDelete(`${P}/customs-tariffs/${id}`) : check(db.from("customs_tariffs").delete().eq("id", id).select("id")), t("tariffs.removed"));
  return <section aria-label={t("tariffs.title")} className="space-y-2 border-t border-border pt-3" data-testid="customs-tariffs">
    <div className="flex flex-wrap items-center justify-between gap-2"><div className="min-w-0 flex-1 basis-60"><h3 className="text-sm font-semibold">{t("tariffs.title")}</h3><p className="text-xs text-muted-foreground">{t("tariffs.help")}</p></div>
      <select aria-label={t("tariffs.filter_country")} className="h-11 min-w-0 max-w-full rounded-md border border-input bg-background px-2 text-base sm:h-9 sm:text-sm" value={country} onChange={(e) => setCountry(e.target.value)}>
        <option value="">{t("tariffs.all_countries")}</option>{countries.map((c) => <option key={c} value={c}>{countryName(c)}</option>)}</select>
      {canEdit && <Button size="sm" variant="outline" className="max-md:min-h-11" onClick={() => setEditing({ country })}>{t("tariffs.add")}</Button>}</div>
    <LedgerList<Tariff> id="customs-tariffs" rows={shown} scope={country} rowKey={(r) => r.id} rowTestId="tariff-row" label={t("tariffs.title")} empty={tariffs.isPending ? t("shared.loading") : t("tariffs.empty")}
      columns={[
        text("label", t("tariffs.label"), (r) => r.label, { kind: "primary", wide: true, cellClassName: "font-medium" }),
        text("country", t("tariffs.country"), (r) => countryName(r.country), { filter: "values" }),
        text("code", t("tariffs.code"), (r) => r.code, { filter: "values" }),
        text("category", t("tariffs.category"), (r) => (r.tec_category == null ? t("tariffs.every_category") : `${formatNumber(Number(r.tec_category))} %`)),
        { ...quantity<Tariff>("rate", t("tariffs.rate"), (r) => Number(r.rate)), cell: (r) => `${formatNumber(Number(r.rate), { maximumFractionDigits: 4 })} %` },
        text("base", t("tariffs.base"), (r) => t(`tariffs.base_${r.base}`), { filter: "values" }),
        text("origin", t("tariffs.origin"), (r) => t(r.tenant_id ? "tariffs.own" : "tariffs.reference"), { filter: "values" }),
        text("validated", t("tariffs.validated"), (r) => t(r.is_validated ? "tariffs.confirmed" : "tariffs.to_confirm"), { filter: "values" }),
        ...(canEdit ? [{ key: "actions", label: t("shared.actions"), kind: "actions" as const, pin: "end" as const, cell: (r: Tariff) => <div className="flex flex-wrap gap-1">
          <Button size="sm" variant="ghost" className="max-md:min-h-11" aria-label={t("tariffs.edit_of", { label: r.label })} onClick={() => setEditing(r)}>{t("cost_types.edit")}</Button>
          {r.tenant_id && <Button size="sm" variant="ghost" className="text-destructive max-md:min-h-11" disabled={remove.isPending} aria-label={t("tariffs.remove_of", { label: r.label })}
            onClick={async () => { if (await appConfirm(t("tariffs.remove_q"))) remove.mutate(r.id); }}>{t("tariffs.remove")}</Button>}</div> }] : []),
      ]} />
    {editing && <TariffDialog row={editing} onClose={() => setEditing(null)} />}
  </section>;
}

function TariffDialog({ row, onClose }: { row: Partial<Tariff>; onClose: () => void }) {
  const { t } = useTranslation("procurement");
  const own = Boolean(row.id && row.tenant_id);
  const [f, setF] = useState({ country: row.country ?? "", code: row.code ?? "", label: row.label ?? "", tec: row.tec_category == null ? "" : String(Number(row.tec_category)), rate: row.rate == null ? "" : String(Number(row.rate)),
    base: row.base ?? "cif", capitalize: row.capitalize ?? true, order: String(row.sort_order ?? 50), is_validated: own ? !!row.is_validated : true, source: own ? row.source ?? "" : "" });
  const code = f.code.trim().toUpperCase();
  // Le calcul des droits ne lit la catégorie que pour DD, et l'exige : la demander ailleurs laisserait croire à un taux par catégorie.
  const byCategory = code === "DD";
  // Une ligne de référence ne se modifie pas : la société enregistre la sienne, qui la remplace.
  const save = useImportMutation(async (_: void) => {
    const body = { country: f.country, code, label: f.label.trim(), tec_category: byCategory ? n(f.tec) : null, rate: n(f.rate), base: f.base, capitalize: f.capitalize,
      sort_order: Number(f.order) || 0, is_validated: f.is_validated, source: f.source.trim() || null };
    if (isApiEnabled()) return own ? apiPatch(`${P}/customs-tariffs/${row.id}`, body) : apiPost(`${P}/customs-tariffs`, body);
    const saved = await check<any[]>(own ? db.from("customs_tariffs").update(body).eq("id", row.id).select("id") : db.from("customs_tariffs").insert({ ...body, tenant_id: await fetchTenantId() }).select("id"));
    if (!saved?.length) throw new Error(t("cost_types.refused"));
  }, t("tariffs.saved"));
  const percent = (v: string) => v.trim() !== "" && n(v) >= 0 && n(v) <= 100;
  const ready = !!f.country && /^[A-Z0-9_]{1,20}$/.test(code) && !!f.label.trim() && percent(f.rate) && (!byCategory || percent(f.tec));
  const input = (id: string, label: string, key: "code" | "label" | "tec" | "rate" | "source" | "order", help?: string) => <div className="space-y-1.5"><Label htmlFor={id}>{label}</Label>
    <Input id={id} className={FIELD} inputMode={["tec", "rate", "order"].includes(key) ? "decimal" : undefined} value={f[key]} onChange={(e) => setF({ ...f, [key]: e.target.value })} />{help && <p className="text-xs text-muted-foreground">{help}</p>}</div>;
  return <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}><DialogContent className="max-w-lg">
    <DialogHeader><DialogTitle>{t(row.id ? "tariffs.edit_title" : "tariffs.add")}</DialogTitle><DialogDescription>{t(row.id && !own ? "tariffs.replaces_reference" : "tariffs.help")}</DialogDescription></DialogHeader>
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="space-y-1.5"><Label htmlFor="tar-country">{t("tariffs.country")}</Label><CountrySelect id="tar-country" className={SELECT} value={f.country} onChange={(country) => setF({ ...f, country })} /></div>
      {input("tar-code", t("tariffs.code"), "code", t("tariffs.code_help"))}
      {input("tar-label", t("tariffs.label"), "label")}
      {byCategory && input("tar-tec", t("tariffs.category"), "tec", t("tariffs.category_help"))}
      {input("tar-rate", t("tariffs.rate"), "rate")}
      <div className="space-y-1.5"><Label htmlFor="tar-base">{t("tariffs.base")}</Label><select id="tar-base" className={SELECT} value={f.base} onChange={(e) => setF({ ...f, base: e.target.value as Tariff["base"] })}>
        <option value="cif">{t("tariffs.base_cif")}</option><option value="cif_plus_duties">{t("tariffs.base_cif_plus_duties")}</option></select></div>
      {input("tar-source", t("tariffs.source"), "source")}
      {input("tar-order", t("tariffs.order"), "order")}
      <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={f.capitalize} onChange={(e) => setF({ ...f, capitalize: e.target.checked })} />{t("cost_types.in_stock_cost")}</label>
      <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={f.is_validated} onChange={(e) => setF({ ...f, is_validated: e.target.checked })} />{t("tariffs.confirmed_by")}</label>
    </div>
    <DialogFooter><Button size="sm" variant="outline" onClick={onClose}>{t("common:actions.cancel")}</Button>
      <Button size="sm" disabled={!ready || save.isPending} onClick={() => save.mutate(undefined, { onSuccess: onClose })}>{t("common:actions.save")}</Button></DialogFooter>
  </DialogContent></Dialog>;
}
