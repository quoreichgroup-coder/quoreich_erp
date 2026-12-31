import { useGLAccounts } from "@/hooks/use-gl-data";
import { useTranslation } from "react-i18next";
import { formatNumber } from "@/lib/locale-format";
import { tr } from "@/i18n";
import { amount, day, LedgerList, text, TotalBar } from "@/components/ledger-grid";
import { dateFr } from "@/lib/document-pdf";
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ExportButtons } from "@/components/ExportButtons";
import { supabase } from "@/integrations/supabase/client";
import { apiGet, apiPut, isApiEnabled } from "@/api/client";
import { fetchTenantId, useTenantId } from "@/hooks/use-tenant";
import { useAPWithholdingRates, useUpsertAPWithholdingRate } from "@/hooks/use-ap-data";

/*
 * Retenues à la source (V136, écart G-31) : catégories (taux, base HT ou TTC, compte 447x du plan de la société),
 * catégorie par fournisseur reprise sur ses factures, retenue prélevée au paiement (la banque ne décaisse que le net),
 * état des retenues pour la déclaration. Aucun taux n'est imposé : ils se saisissent selon la loi fiscale du pays.
 */
const fmt = (n: unknown) => formatNumber(Number(n ?? 0), { maximumFractionDigits: 2 });
const today = () => new Date().toISOString().slice(0, 10);
const monthStart = () => today().slice(0, 8) + "01";

/** Choix de la catégorie de retenue (fiche fournisseur, facture). */
export function WithholdingSelect({ id, value, onChange, label }: {
  id: string; value: string | null | undefined; onChange: (v: string | null) => void; label?: string;
}) {
  useTranslation("payables");
  const { data: rates = [] } = useAPWithholdingRates();
  return (
    <div className="grid min-w-0 gap-1.5">
      <Label htmlFor={id} className="text-xs">{label ?? tr("payables:withholding.label")}</Label>
      <select id={id} className="h-8 w-full min-w-0 rounded-md border border-input bg-background px-2 text-xs" value={value ?? ""} onChange={(e) => onChange(e.target.value || null)}>
        <option value="">{tr("payables:withholding.none")}</option>
        {(rates as any[]).filter((r) => (r.is_active && (!r.valid_to || r.valid_to >= today())) || r.id === value).map((r) => (
          <option key={r.id} value={r.id}>{`${r.category} — ${r.rate_pct} % (${r.base === "gross" ? tr("payables:withholding.gross") : tr("payables:withholding.net")})${validity(r)}`}</option>))}
      </select>
    </div>
  );
}

const validity = (r: any) => (r.valid_from || r.valid_to ? ` · ${r.valid_from ? tr("payables:withholding.from_date", { date: dateFr(r.valid_from) }) : ""}${r.valid_to ? ` ${tr("payables:withholding.to_date", { date: dateFr(r.valid_to) })}` : ""}` : "");
const blank = { category: "", rate_pct: "", base: "net", gl_account: "", min_base: "", valid_from: "", valid_to: "" };
const num = (v: string) => (v.trim() === "" ? null : Number(v.replace(/\s/g, "").replace(",", ".")));

/** Réglages de la société : retenues actives, pas d'arrondi (V137). */
export function WithholdingSettingsCard() {
  useTranslation(["payables", "maintenance"]);
  const { data: tenantId } = useTenantId();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["withholding-settings", tenantId],
    enabled: Boolean(tenantId),
    queryFn: async (): Promise<any> => {
      if (isApiEnabled()) return apiGet<any>("/api/v1/ap/settings/withholding");
      const { data, error } = await (supabase as any).from("ap_withholding_settings").select("*").maybeSingle();
      if (error) throw error;
      return data;
    },
  });
  const save = useMutation({
    mutationFn: async (v: { enabled: boolean; rounding_step: number }) => {
      if (isApiEnabled()) return apiPut("/api/v1/ap/settings/withholding", v);
      const { error } = await (supabase as any).from("ap_withholding_settings").upsert({ tenant_id: await fetchTenantId(), ...v, updated_at: new Date().toISOString() });
      if (error) throw error;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["withholding-settings"] }); toast.success(tr("payables:withholding.settings_saved")); },
    onError: (e: Error) => toast.error(e.message),
  });
  const enabled = q.data ? Boolean(q.data.enabled) : true;
  const step = q.data ? Number(q.data.rounding_step) : 1;
  return (
    <div className="bg-card border border-border rounded-lg p-3 flex flex-wrap items-end gap-4 text-xs" data-testid="withholding-settings">
      <label className="flex items-center gap-2"><input type="checkbox" checked={enabled} disabled={save.isPending}
        onChange={(e) => save.mutate({ enabled: e.target.checked, rounding_step: step })} />{tr("payables:withholding.apply")}</label>
      <div className="space-y-1"><Label className="text-xs" htmlFor="wh-rounding">{tr("payables:withholding.rounding")}</Label>
        <select id="wh-rounding" className="h-8 px-2 rounded-md border border-input bg-background text-xs" value={String(step)} disabled={save.isPending}
          onChange={(e) => save.mutate({ enabled, rounding_step: Number(e.target.value) })}>
          {[["0.01", tr("payables:withholding.round_cent")], ["1", tr("payables:withholding.round_1")], ["5", tr("payables:withholding.round_5")], ["10", tr("payables:withholding.round_10")], ["100", tr("payables:withholding.round_100")]].map(([v, l]) => <option key={v} value={String(Number(v))}>{l}</option>)}
        </select></div>
      <p className="text-muted-foreground basis-full">{tr("payables:withholding.frozen")}</p>
    </div>
  );
}

/** Catégories de retenue : création, modification, activation. */
export function WithholdingRatesPanel() {
  useTranslation(["payables", "maintenance"]);
  const { data: rates = [] } = useAPWithholdingRates();
  const save = useUpsertAPWithholdingRate();
  const [form, setForm] = useState<Record<string, string>>(blank);
  const [editing, setEditing] = useState<string | null>(null);
  const { data: accounts = [] } = useGLAccounts();
  const postable = (accounts as any[]).filter((a) => a.is_active && !a.is_header && a.account_type === "liability");
  const submit = () => {
    const row = { category: form.category.trim(), rate_pct: Number(String(form.rate_pct).replace(",", ".")), base: form.base, gl_account: form.gl_account.trim() || null,
      min_base: num(form.min_base), valid_from: form.valid_from || null, valid_to: form.valid_to || null };
    save.mutate(editing ? { id: editing, ...row } : { ...row, is_active: true }, { onSuccess: () => { setForm(blank); setEditing(null); } });
  };
  return (
    <div className="bg-card border border-border rounded-lg" data-testid="withholding-rates">
      <div className="p-3 border-b border-border">
        <h3 className="text-sm font-semibold text-foreground">{tr("payables:withholding.rates")}</h3>
        <p className="text-xs text-muted-foreground">{tr("payables:withholding.rates_hint")}</p>
      </div>
      <LedgerList<any> id="ap-withholding-rates" rows={rates as any[]} rowKey={(w) => w.id} label={tr("payables:withholding.rates")} empty={tr("payables:withholding.no_category")} pageSize={100}
        columns={[
          text("category", tr("payables:withholding.category"), (w) => w.category, { kind: "primary", cellClassName: "font-medium" }),
          { ...amount<any>("rate", tr("payables:withholding.rate"), (w) => Number(w.rate_pct)), cell: (w) => `${w.rate_pct} %` },
          text("base", tr("payables:withholding.base"), (w) => (w.base === "gross" ? tr("payables:withholding.gross") : tr("payables:withholding.net")), { filter: "values" }),
          { ...amount<any>("min", tr("payables:withholding.threshold"), (w) => Number(w.min_base ?? 0)), cell: (w) => (w.min_base != null ? fmt(w.min_base) : "—") },
          text("validity", tr("payables:withholding.validity"), (w) => validity(w).replace(" · ", "") || tr("payables:withholding.permanent"), { wide: true }),
          text("account", tr("payables:withholding.account"), (w) => w.gl_account, { cellClassName: "font-mono" }),
          text("active", tr("payables:withholding.active"), (w) => (w.is_active ? tr("payables:withholding.yes") : tr("payables:withholding.no")), { filter: "values" }),
          { key: "actions", label: tr("payables:transactions.col_actions"), kind: "actions", pin: "end", cell: (w) => <div className="flex flex-wrap gap-1">
            <Button size="sm" variant="ghost" className="h-6 text-[10px]" onClick={() => { setEditing(w.id); setForm({ category: w.category, rate_pct: String(w.rate_pct), base: w.base ?? "net", gl_account: w.gl_account ?? "",
              min_base: w.min_base != null ? String(w.min_base) : "", valid_from: w.valid_from ?? "", valid_to: w.valid_to ?? "" }); }}>{tr("payables:withholding.edit")}</Button>
            <Button size="sm" variant="ghost" className="h-6 text-[10px]" onClick={() => save.mutate({ id: w.id, is_active: !w.is_active })}>{w.is_active ? tr("payables:withholding.disable") : tr("payables:withholding.enable")}</Button></div> },
        ]} />
      <div className="p-3 flex flex-wrap items-end gap-2 border-t border-border">
        <div className="space-y-1"><Label className="text-xs" htmlFor="wh-category">{tr("payables:withholding.category")}</Label>
          <Input id="wh-category" className="h-8 text-xs w-48" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} /></div>
        <div className="space-y-1"><Label className="text-xs" htmlFor="wh-rate">{tr("payables:withholding.rate")}</Label>
          <Input id="wh-rate" className="h-8 text-xs w-20" inputMode="decimal" value={form.rate_pct} onChange={(e) => setForm({ ...form, rate_pct: e.target.value })} /></div>
        <div className="space-y-1"><Label className="text-xs" htmlFor="wh-base">{tr("payables:withholding.base")}</Label>
          <select id="wh-base" className="h-8 px-2 rounded-md border border-input bg-background text-xs" value={form.base} onChange={(e) => setForm({ ...form, base: e.target.value })}>
            <option value="net">{tr("payables:withholding.amount_net")}</option><option value="gross">{tr("payables:withholding.amount_gross")}</option></select></div>
        <div className="space-y-1"><Label className="text-xs" htmlFor="wh-min">{tr("payables:withholding.threshold_field")}</Label>
          <Input id="wh-min" className="h-8 text-xs w-28" inputMode="decimal" value={form.min_base} onChange={(e) => setForm({ ...form, min_base: e.target.value })} /></div>
        <div className="space-y-1"><Label className="text-xs" htmlFor="wh-valid-from">{tr("payables:withholding.valid_from")}</Label>
          <Input id="wh-valid-from" type="date" className="h-8 text-xs" value={form.valid_from} onChange={(e) => setForm({ ...form, valid_from: e.target.value })} /></div>
        <div className="space-y-1"><Label className="text-xs" htmlFor="wh-valid-to">{tr("payables:withholding.valid_to")}</Label>
          <Input id="wh-valid-to" type="date" className="h-8 text-xs" value={form.valid_to} onChange={(e) => setForm({ ...form, valid_to: e.target.value })} /></div>
        <div className="space-y-1"><Label className="text-xs" htmlFor="wh-account">{tr("payables:withholding.account_field")}</Label>
          <select id="wh-account" className="h-11 w-full min-w-0 max-w-full rounded-md border border-input bg-background px-2 text-base sm:h-8 sm:w-64 sm:text-xs" value={form.gl_account} onChange={(e) => setForm({ ...form, gl_account: e.target.value })}>
            <option value="">—</option>{form.gl_account && !postable.some((a) => a.code === form.gl_account) && <option value={form.gl_account}>{form.gl_account}</option>}
            {postable.map((a) => <option key={a.id} value={a.code}>{a.code} — {a.name}</option>)}</select></div>
        <Button size="sm" className="h-8 text-xs" disabled={save.isPending || !form.category.trim() || !(Number(String(form.rate_pct).replace(",", ".")) >= 0)} onClick={submit}
          data-testid="withholding-save">{editing ? tr("payables:withholding.save") : tr("payables:withholding.add")}</Button>
        {editing && <Button size="sm" variant="ghost" className="h-8 text-xs" onClick={() => { setEditing(null); setForm(blank); }}>{tr("payables:withholding.cancel")}</Button>}
      </div>
    </div>
  );
}

/** État des retenues prélevées sur une période (déclaration mensuelle). */
export function WithholdingStatement() {
  useTranslation(["payables", "maintenance"]);
  const { data: tenantId } = useTenantId();
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(today());
  const q = useQuery({
    queryKey: ["withholding-statement", tenantId, from, to],
    enabled: Boolean(tenantId) && Boolean(from) && Boolean(to),
    queryFn: async (): Promise<any[]> => {
      if (isApiEnabled()) return apiGet<any[]>(`/api/v1/ap/withholding-statement?from=${from}&to=${to}`);
      const { data, error } = await (supabase as any).rpc("withholding_statement", { _from: from, _to: to });
      if (error) throw error;
      return data ?? [];
    },
  });
  // Une ligne par paiement, sans identifiant propre : son rang dans l'état la désigne.
  const rows = useMemo(() => (q.data ?? []).map((r, i) => ({ ...r, key: String(i) })), [q.data]);
  return (
    <div className="bg-card border border-border rounded-lg p-3 space-y-2" data-testid="withholding-statement">
      <div className="flex flex-wrap items-end gap-2 justify-between">
        <div>
          <h3 className="text-sm font-semibold text-foreground">{tr("payables:withholding.statement")}</h3>
          <p className="text-xs text-muted-foreground">{tr("payables:withholding.statement_hint")}</p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <div className="space-y-1"><Label className="text-xs" htmlFor="wh-from">{tr("payables:withholding.from")}</Label><Input id="wh-from" type="date" className="h-8 text-xs" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
          <div className="space-y-1"><Label className="text-xs" htmlFor="wh-to">{tr("payables:withholding.to")}</Label><Input id="wh-to" type="date" className="h-8 text-xs" value={to} onChange={(e) => setTo(e.target.value)} /></div>
        </div>
      </div>
      <LedgerList<any> id="ap-withholding-statement" rows={rows} rowKey={(r) => r.key} scope={`${from}|${to}`} label={tr("payables:withholding.statement")} empty={tr("payables:withholding.statement_empty")}
        columns={[
          day("date", tr("payables:withholding.date"), (r) => r.payment_date),
          text("supplier", tr("payables:withholding.supplier"), (r) => r.supplier_name, { kind: "primary" }),
          text("tax_id", tr("payables:withholding.tax_id"), (r) => r.supplier_tax_id),
          text("invoice", tr("payables:withholding.invoice"), (r) => r.invoice_number),
          text("category", tr("payables:withholding.category"), (r) => (r.category ? `${r.category} (${r.rate_pct} %)` : null), { wide: true }),
          amount("base", tr("payables:withholding.base"), (r) => Number(r.base_amount ?? 0)),
          amount("withheld", tr("payables:withholding.withheld"), (r) => Number(r.withheld ?? 0)),
          text("account", tr("payables:withholding.account"), (r) => r.gl_account, { cellClassName: "font-mono" }),
        ]}
        tools={(shown) => <ExportButtons label={tr("payables:withholding.export")} filename={`retenues-a-la-source-${from}-${to}`} sheetName={tr("payables:withholding.sheet")}
            rows={shown.map((r) => ({ date: r.payment_date, fournisseur: r.supplier_name, ifu: r.supplier_tax_id ?? "", facture: r.invoice_number, categorie: r.category ?? "",
              taux: Number(r.rate_pct ?? 0), base: Number(r.base_amount ?? 0), retenue: Number(r.withheld ?? 0), compte: r.gl_account ?? "", reference: r.reference ?? "" }))}
            columns={[{ key: "date", header: tr("payables:withholding.date") }, { key: "fournisseur", header: tr("payables:withholding.supplier") }, { key: "ifu", header: tr("payables:withholding.tax_id") }, { key: "facture", header: tr("payables:withholding.invoice") },
              { key: "categorie", header: tr("payables:withholding.category") }, { key: "taux", header: tr("payables:withholding.rate") }, { key: "base", header: tr("payables:withholding.base") }, { key: "retenue", header: tr("payables:withholding.withheld") },
              { key: "compte", header: tr("payables:withholding.account") }, { key: "reference", header: tr("payables:withholding.reference") }]} />}
        total={(shown) => <TotalBar testId="ap-withholding-statement-total" label={tr("payables:transactions.col_total")} values={[[tr("payables:withholding.base"), fmt(shown.reduce((s, r) => s + Number(r.base_amount ?? 0), 0))],
          [tr("payables:withholding.withheld"), fmt(shown.reduce((s, r) => s + Number(r.withheld ?? 0), 0))]]} />} />
    </div>
  );
}
