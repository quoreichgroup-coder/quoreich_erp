import { CountrySelect, CurrencySelect } from "@/components/ReferenceSelects";
import { PageHeader } from "@/components/PageHeader";
import { useRef, useState } from "react";
import { useBaseCurrency } from "@/hooks/use-exchange-rates";
import { Attachments } from "@/components/Attachments";
import { SupplierSheet } from "@/components/SupplierSheet";
import { MissingDocument } from "@/components/ListSearch";
import { rowButton, useAddress } from "@/hooks/use-address";
import { SupplierAccountField } from "@/components/SupplierAccountField";
import { AccountSetSelect } from "@/components/AccountSets";
import { WithholdingSelect } from "@/components/Withholding";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { LedgerList, text } from "@/components/ledger-grid";
import { SidePanelContent } from "@/components/ui/side-panel";
import { tr } from "@/i18n";
import { formatDateTime } from "@/lib/locale-format";
import { useTranslation } from "react-i18next";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { StatusBadge } from "@/components/StatusBadge";
import { Plus, Search, Pencil, Trash2, Truck, Loader2, ShieldCheck } from "lucide-react";
import {
  useSuppliers, useCreateSupplier, useUpdateSupplier, useDeleteSupplier, useVerifySupplierBank, useSupplierChangeLog, type Supplier,
} from "@/hooks/use-ap-data";
import { usePaymentTerms } from "@/hooks/use-ap-payments";
import { useMyAccess } from "@/hooks/use-my-access";
import { useProcurementSettings } from "@/hooks/use-procurement-data";
import { useAuth } from "@/contexts/AuthContext";
import { INCOTERMS, SUPPLIER_FIELD_LABELS, bankStatus, validateSupplier } from "@/lib/supplier";
import { TERMS_DATE_BASES, TERMS_DATE_BASIS_LABELS } from "@/lib/ap-invoice-defaults";

/*
 * Fiches fournisseurs (V56 ; SAP fiche fournisseur, Sage fiche tiers). Identification, coordonnées,
 * conditions d'achat et coordonnées bancaires ; un changement de compte ou de BIC rend les
 * coordonnées « à valider » par une autre personne (double contrôle), sans quoi la base refuse
 * tout virement à ce fournisseur.
 */
type Form = Record<string, string>;
const FIELDS = ["name", "legal_name", "rccm", "tax_id", "tax_regime", "category", "contact_name", "email", "phone", "address", "city",
  "country", "currency", "default_incoterm", "lead_time_days", "payment_terms", "bank_name", "bank_account", "bank_swift", "notes", "status", "account_set_id", "withholding_rate_id", "withholding_exempt_until", "withholding_exempt_ref",
  "default_forwarder_id", "default_transport_mode", "terms_date_basis", "payment_term_id"] as const;
const SELECT = "h-11 w-full min-w-0 rounded-md border border-input bg-background px-2 text-base sm:h-8 sm:text-xs";
const emptyForm: Form = Object.fromEntries(FIELDS.map((f) => [f, ""])) as Form;
Object.assign(emptyForm, { currency: "", payment_terms: "30", lead_time_days: "0", status: "active" });

function toForm(s: Supplier): Form {
  return Object.fromEntries(FIELDS.map((f) => [f, (s as any)[f] == null ? "" : String((s as any)[f])])) as Form;
}

function toRow(f: Form, base: string) {
  const nul = (v: string) => (v.trim() === "" ? null : v.trim());
  return {
    name: f.name.trim(), legal_name: nul(f.legal_name), rccm: nul(f.rccm), tax_id: nul(f.tax_id), tax_regime: nul(f.tax_regime),
    category: nul(f.category), contact_name: nul(f.contact_name), email: nul(f.email), phone: nul(f.phone), address: nul(f.address),
    city: nul(f.city), country: nul(f.country.toUpperCase()), currency: (f.currency.trim() || base).toUpperCase(),
    default_incoterm: nul(f.default_incoterm), lead_time_days: Number(f.lead_time_days || 0), payment_terms: Number(f.payment_terms || 30),
    bank_name: nul(f.bank_name), bank_account: nul(f.bank_account), bank_swift: nul(f.bank_swift.toUpperCase()), notes: nul(f.notes),
    status: f.status || "active", account_set_id: nul(f.account_set_id), withholding_rate_id: nul(f.withholding_rate_id),
    withholding_exempt_until: nul(f.withholding_exempt_until), withholding_exempt_ref: nul(f.withholding_exempt_ref),
    default_forwarder_id: nul(f.default_forwarder_id), default_transport_mode: nul(f.default_transport_mode),
    terms_date_basis: nul(f.terms_date_basis), payment_term_id: nul(f.payment_term_id),
  };
}

function Field({ id, label, value, onChange, placeholder, type = "text" }: {
  id: string; label: string; value: string; onChange: (v: string) => void; placeholder?: string; type?: string;
}) {
  return (
    <div className="grid min-w-0 content-start gap-1.5">
      <Label htmlFor={id} className="text-xs">{label}</Label>
      <Input id={id} type={type} className="h-11 min-w-0 text-base sm:h-8 sm:text-xs" value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

const EMPTY_VALUE = "∅";
const PHONE_EXAMPLE = "+226 70 00 00 00";

function ChangeLog({ supplierId }: { supplierId: string }) {
  const { data: rows = [] } = useSupplierChangeLog(supplierId);
  if (rows.length === 0) return null;
  return (
    <section aria-label={tr("payables:suppliers.changes")} className="space-y-1">
      <h3 className="text-xs font-semibold">{tr("payables:suppliers.changes")}</h3>
      <ul className="text-[11px] text-muted-foreground space-y-0.5 max-h-28 overflow-auto">
        {rows.map((r) => (
          <li key={r.id}>{formatDateTime(r.changed_at)} — {SUPPLIER_FIELD_LABELS[r.field] ?? r.field} : {r.old_value || EMPTY_VALUE} → {r.new_value || EMPTY_VALUE}</li>
        ))}
      </ul>
    </section>
  );
}

const Suppliers = () => {
  useTranslation(["payables", "procurement", "maintenance", "platform", "inventory"]);
  const base = useBaseCurrency();
  const { data: suppliers = [], isLoading, isFetching } = useSuppliers();
  // La fiche ouverte et son onglet sont dans l'adresse : un lien ou un rechargement les retrouve.
  const [address, setAddress] = useAddress();
  const sheetTrigger = useRef<HTMLButtonElement | null>(null);
  const openSheet = (s: Supplier, trigger: HTMLButtonElement | null) => { sheetTrigger.current = trigger; setAddress({ supplier: s.id, section: null }); };
  const viewed = suppliers.find((s) => s.id === address.get("supplier"));
  const { data: terms = [] } = usePaymentTerms();
  const createSupplier = useCreateSupplier();
  const updateSupplier = useUpdateSupplier();
  const deleteSupplier = useDeleteSupplier();
  const verify = useVerifySupplierBank();
  const { user } = useAuth();
  const { data: access } = useMyAccess();
  // Droits du catalogue (V57), attribuables à tout rôle dans Paramètres → Rôles et autorisations.
  const perms = new Set(access?.permissions ?? []);
  const canManage = perms.has("suppliers.manage");
  const canDelete = perms.has("suppliers.delete");
  const canVerify = perms.has("suppliers.verify_bank");
  const canSeeAccount = perms.has("suppliers.view_bank");
  const { data: settings } = useProcurementSettings();
  const dualControl = settings?.bank_dual_control ?? true;

  const [search, setSearch] = useState("");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [account, setAccount] = useState<string | null | undefined>(undefined);
  const [editing, setEditing] = useState<Supplier | null>(null);
  const [deleting, setDeleting] = useState<Supplier | null>(null);
  const [form, setForm] = useState<Form>(emptyForm);
  const set = (k: string) => (v: string) => setForm((f) => ({ ...f, [k]: v }));

  const q = search.toLowerCase();
  const filtered = suppliers.filter((s) => `${s.name} ${s.email ?? ""} ${s.tax_id ?? ""} ${s.city ?? ""}`.toLowerCase().includes(q));
  const aValider = suppliers.filter((s) => bankStatus(s) === "pending").length;
  const error = validateSupplier(toRow(form, base));

  const openCreate = () => { setEditing(null); setForm({ ...emptyForm, currency: base }); setDialogOpen(true); };
  const openEdit = (s: Supplier) => { setEditing(s); setForm(toForm(s)); setAccount(undefined); setDialogOpen(true); };
  const handleSave = async () => {
    if (error) return;
    // Refus déjà signalé par le toast de la mutation : la fiche reste ouverte, sans rejet non géré.
    try {
      if (editing) {
        const { bank_account, ...row } = toRow(form, base);
        // Fiche sans compte : le champ simple. Sinon, le masque n'est jamais renvoyé ; vide = compte inchangé.
        const sent = !editing.bank_account ? bank_account : account === null ? null : account?.trim() || undefined;
        await updateSupplier.mutateAsync({ id: editing.id, ...row, ...(sent === undefined ? {} : { bank_account: sent }) } as any);
      }
      else await createSupplier.mutateAsync(toRow(form, base) as any);
      setDialogOpen(false);
    } catch { /* déjà affiché */ }
  };
  const bankLabel = (s: Supplier) => ({ none: null, verified: tr("payables:suppliers.bank_verified"), pending: tr("payables:suppliers.bank_pending") })[bankStatus(s)];
  const statusLabel = (s: Supplier) => (s.status === "active" ? tr("payables:suppliers.active") : tr("payables:suppliers.inactive"));
  const current = editing ? suppliers.find((s) => s.id === editing.id) ?? editing : null;

  return (
    <PageShell>
      <Breadcrumb items={[{ label: tr("payables:suppliers.breadcrumb_group") }, { label: tr("payables:suppliers.breadcrumb_payables"), href: "/payables" }, { label: tr("payables:suppliers.breadcrumb_master") }]} />
      <GuidanceBanner title={tr("payables:suppliers.title")} description={tr("payables:suppliers.banner")} />
      <PageHeader title={tr("payables:suppliers.title")} description={<p className="text-xs text-muted-foreground">{tr("payables:suppliers.description")}</p>} actions={canManage && <Button onClick={openCreate} className="gap-1.5"><Plus className="w-4 h-4" /> {tr("payables:suppliers.add")}</Button>} />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 mb-6">
        <Card className="border border-border"><CardContent className="p-4">
          <p className="text-xs text-muted-foreground">{tr("payables:suppliers.title")}</p><p className="text-2xl font-bold">{suppliers.length}</p>
        </CardContent></Card>
        <Card className="border border-border"><CardContent className="p-4">
          <p className="text-xs text-muted-foreground">{tr("payables:suppliers.kpi_active")}</p><p className="text-2xl font-bold text-success">{suppliers.filter((s) => s.status === "active").length}</p>
        </CardContent></Card>
        <Card className="border border-border"><CardContent className="p-4">
          <p className="text-xs text-muted-foreground">{tr("payables:suppliers.kpi_to_verify")}</p>
          <p className={aValider > 0 ? "text-2xl font-bold text-destructive" : "text-2xl font-bold"}>{aValider}</p>
        </CardContent></Card>
      </div>

      <Card className="border border-border">
        <CardHeader className="pb-3">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <CardTitle className="text-base flex items-center gap-2"><Truck className="w-5 h-5 text-primary" /> {tr("payables:suppliers.directory")}</CardTitle>
            <div className="relative w-full sm:w-72">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <Input placeholder={tr("payables:suppliers.search_ph")} aria-label={tr("payables:suppliers.search")} value={search} onChange={(e) => setSearch(e.target.value)} className="pl-9" />
            </div>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          <LedgerList<Supplier> id="suppliers" rows={filtered} scope={search} rowKey={(s) => s.id} rowTestId="supplier-row" onRow={(s) => openSheet(s, rowButton(s.name))} label={tr("payables:suppliers.directory")}
            empty={isLoading ? <Loader2 className="mx-auto h-5 w-5 animate-spin text-muted-foreground" /> : tr("payables:suppliers.empty")}
            columns={[
              text("name", tr("payables:suppliers.col_name"), (s) => s.name, { kind: "primary", cellClassName: "font-medium",
                cell: (s) => <Button type="button" variant="link" className="h-auto min-h-11 max-w-full justify-start whitespace-normal break-words p-0 text-left font-medium md:min-h-0"
                  onClick={(event) => { event.stopPropagation(); openSheet(s, event.currentTarget); }}>{s.name}</Button> }),
              text("contact", tr("payables:suppliers.col_contact"), (s) => s.contact_name || s.email || s.phone, { wide: true, cellClassName: "text-muted-foreground [overflow-wrap:anywhere]" }),
              text("tax", tr("payables:suppliers.col_tax"), (s) => s.tax_id, { cellClassName: "font-mono text-muted-foreground" }),
              text("city", tr("payables:suppliers.col_city"), (s) => [s.city, s.country].filter(Boolean).join(", ")),
              text("terms", tr("payables:suppliers.col_terms"), (s) => [tr("payables:suppliers.days", { count: s.payment_terms ?? 30 }), s.currency ?? base, s.default_incoterm,
                s.lead_time_days ? tr("payables:suppliers.delivered_in", { count: s.lead_time_days }) : ""].filter(Boolean).join(" · "), { wide: true }),
              { key: "bank", label: tr("payables:suppliers.col_bank"), filter: "values", text: bankLabel,
                cell: (s) => { const b = bankStatus(s); return b === "none" ? "—" : <StatusBadge status={b === "verified" ? "success" : "error"} label={bankLabel(s)!} />; } },
              { key: "status", label: tr("payables:suppliers.col_status"), filter: "values", text: statusLabel,
                cell: (s) => <StatusBadge status={s.status === "active" ? "success" : "neutral"} label={statusLabel(s)} /> },
              { key: "actions", label: tr("payables:suppliers.col_actions"), kind: "actions", pin: "end", headClassName: "text-right", cell: (s) => (
                <div className="flex flex-wrap items-center justify-end gap-1" onClick={(event) => event.stopPropagation()}>
                  {canManage && <Button variant="ghost" size="icon" className="md:h-8 md:w-8" aria-label={tr("payables:suppliers.edit", { name: s.name })} onClick={() => openEdit(s)}><Pencil className="w-4 h-4 text-muted-foreground" /></Button>}
                  {canDelete && <Button variant="ghost" size="icon" className="md:h-8 md:w-8" aria-label={tr("payables:suppliers.delete", { name: s.name })} onClick={() => setDeleting(s)}><Trash2 className="w-4 h-4 text-destructive" /></Button>}
                </div>) },
            ]} />
        </CardContent>
      </Card>

      <MissingDocument requested={address.get("supplier")} found={!!viewed} reading={isLoading || isFetching} />
      {viewed && <SupplierSheet key={viewed.id} supplier={viewed} section={address.get("section")} returnFocusRef={sheetTrigger} canSeeHistory={canVerify || canDelete} onSection={(section) => setAddress({ section })}
        onClose={() => setAddress({ supplier: null, section: null })} onEdit={canManage ? () => { setAddress({ supplier: null, section: null }); openEdit(viewed); } : undefined} />}

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        {dialogOpen && <SidePanelContent size="document">
          <DialogHeader>
            <DialogTitle>{editing ? tr("payables:suppliers.form_edit", { name: editing.name }) : tr("payables:suppliers.form_new")}</DialogTitle>
            <DialogDescription className="text-xs">{tr("payables:suppliers.form_hint")}</DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-1">
            <section aria-label={tr("payables:suppliers.identification")} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Field id="sup-name" label={tr("payables:suppliers.name")} value={form.name} onChange={set("name")} placeholder={tr("payables:suppliers.name_ph")} />
              <Field id="sup-legal" label={tr("payables:suppliers.legal_name")} value={form.legal_name} onChange={set("legal_name")} />
              <Field id="sup-tax" label={tr("payables:suppliers.tax_id")} value={form.tax_id} onChange={set("tax_id")} />
              <Field id="sup-rccm" label={tr("payables:suppliers.rccm")} value={form.rccm} onChange={set("rccm")} />
              <Field id="sup-regime" label={tr("payables:suppliers.tax_regime")} value={form.tax_regime} onChange={set("tax_regime")} placeholder={tr("payables:suppliers.tax_regime_ph")} />
              <Field id="sup-category" label={tr("payables:suppliers.category")} value={form.category} onChange={set("category")} />
            </section>
            <section aria-label={tr("payables:suppliers.contact_details")} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Field id="sup-contact" label={tr("payables:suppliers.contact")} value={form.contact_name} onChange={set("contact_name")} />
              <Field id="sup-email" label={tr("payables:suppliers.email")} type="email" value={form.email} onChange={set("email")} />
              <Field id="sup-phone" label={tr("payables:suppliers.phone")} value={form.phone} onChange={set("phone")} placeholder={PHONE_EXAMPLE} />
              <Field id="sup-address" label={tr("payables:suppliers.address")} value={form.address} onChange={set("address")} />
              <Field id="sup-city" label={tr("payables:suppliers.city")} value={form.city} onChange={set("city")} />
              <div className="grid min-w-0 content-start gap-1.5"><Label htmlFor="sup-country" className="text-xs">{tr("payables:suppliers.country")}</Label>
                <CountrySelect id="sup-country" className={SELECT} value={form.country} onChange={set("country")} /></div>
            </section>
            <section aria-label={tr("payables:suppliers.terms")} className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {terms.length > 0 && <div className="grid min-w-0 content-start gap-1.5">
                <Label htmlFor="sup-payment-term" className="text-xs">{tr("payables:payment_settings.term")}</Label>
                <select id="sup-payment-term" className={SELECT} value={form.payment_term_id} onChange={(e) => set("payment_term_id")(e.target.value)}>
                  <option value="">{tr("payables:payment_settings.simple_delay")}</option>
                  {terms.filter((x) => x.is_active || x.id === form.payment_term_id).map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
                </select>
              </div>}
              <Field id="sup-terms" label={tr("payables:suppliers.payment_terms")} type="number" value={form.payment_terms} onChange={set("payment_terms")} />
              <div className="grid min-w-0 content-start gap-1.5">
                <Label htmlFor="sup-terms-basis" className="text-xs">{tr("payables:suppliers.terms_basis")}</Label>
                <select id="sup-terms-basis" className={SELECT} value={form.terms_date_basis} onChange={(e) => set("terms_date_basis")(e.target.value)}>
                  <option value="">{tr("payables:suppliers.company_rule")}</option>
                  {TERMS_DATE_BASES.map((b) => <option key={b} value={b}>{TERMS_DATE_BASIS_LABELS[b]}</option>)}
                </select>
              </div>
              <Field id="sup-lead" label={tr("payables:suppliers.lead_time")} type="number" value={form.lead_time_days} onChange={set("lead_time_days")} />
              <div className="grid min-w-0 content-start gap-1.5"><Label htmlFor="sup-currency" className="text-xs">{tr("payables:suppliers.currency")}</Label>
                <CurrencySelect id="sup-currency" className={SELECT} value={form.currency} onChange={set("currency")} /></div>
              <div className="grid min-w-0 content-start gap-1.5">
                <Label htmlFor="sup-incoterm" className="text-xs">{tr("payables:suppliers.incoterm")}</Label>
                <select id="sup-incoterm" className={SELECT} value={form.default_incoterm} onChange={(e) => set("default_incoterm")(e.target.value)}>
                  <option value="">—</option>{INCOTERMS.map((i) => <option key={i.code} value={i.code}>{i.code} — {i.label}</option>)}
                </select>
              </div>
              {/* V188 : repris par le dossier d'import ouvert à l'approbation d'une commande import. */}
              <div className="grid min-w-0 content-start gap-1.5">
                <Label htmlFor="sup-forwarder" className="text-xs">{tr("payables:suppliers.forwarder")}</Label>
                <select id="sup-forwarder" className={SELECT} value={form.default_forwarder_id} onChange={(e) => set("default_forwarder_id")(e.target.value)}>
                  <option value="">—</option>
                  {suppliers.filter((x) => x.id !== editing?.id && x.status !== "inactive").map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                </select>
              </div>
              <div className="grid min-w-0 content-start gap-1.5">
                <Label htmlFor="sup-transport" className="text-xs">{tr("payables:suppliers.transport")}</Label>
                <select id="sup-transport" className={SELECT} value={form.default_transport_mode} onChange={(e) => set("default_transport_mode")(e.target.value)}>
                  <option value="">—</option><option value="sea">{tr("payables:suppliers.sea")}</option><option value="air">{tr("payables:suppliers.air")}</option>
                  <option value="road">{tr("payables:suppliers.road")}</option><option value="rail">{tr("payables:suppliers.rail")}</option><option value="multimodal">{tr("payables:suppliers.multimodal")}</option>
                </select>
              </div>
              <div className="min-w-0 sm:col-span-2 lg:col-span-1"><AccountSetSelect kind="supplier" value={form.account_set_id} onChange={(v) => set("account_set_id")(v ?? "")} /></div>
              <div className="min-w-0 sm:col-span-2 lg:col-span-1"><WithholdingSelect id="sup-withholding" value={form.withholding_rate_id} onChange={(v) => set("withholding_rate_id")(v ?? "")} /></div>
              <Field id="sup-exempt-ref" label={tr("payables:suppliers.exempt_ref")} value={form.withholding_exempt_ref} onChange={set("withholding_exempt_ref")} />
              <Field id="sup-exempt-until" label={tr("payables:suppliers.exempt_until")} type="date" value={form.withholding_exempt_until} onChange={set("withholding_exempt_until")} />
            </section>
            <section aria-label={tr("payables:suppliers.bank_details")} className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <Field id="sup-bank" label={tr("payables:suppliers.bank")} value={form.bank_name} onChange={set("bank_name")} />
              {editing?.bank_account
                ? <SupplierAccountField key={editing.id} supplierId={editing.id} masked={editing.bank_account} value={account} onChange={setAccount} canReveal={canSeeAccount} />
                : <Field id="sup-account" label={tr("payables:suppliers.account")} value={form.bank_account} onChange={set("bank_account")} />}
              <Field id="sup-swift" label={tr("payables:suppliers.swift")} value={form.bank_swift} onChange={set("bank_swift")} />
            </section>
            {current && bankStatus(current) === "pending" && (
              <div className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-xs flex items-center justify-between gap-2 flex-wrap" role="status">
                <span>{dualControl
                  ? tr("payables:suppliers.pending_dual")
                  : tr("payables:suppliers.pending_simple")}</span>
                {canVerify && (!dualControl || current.bank_changed_by !== user?.id) && (
                  <Button size="sm" variant="outline" className="gap-1.5" disabled={verify.isPending} onClick={() => verify.mutate(current.id)}>
                    <ShieldCheck className="w-3.5 h-3.5" /> {tr("payables:suppliers.verify")}
                  </Button>
                )}
              </div>
            )}
            {editing && (
              <div className="grid min-w-0 content-start gap-1.5">
                <Label htmlFor="sup-status" className="text-xs">{tr("payables:suppliers.col_status")}</Label>
                <select id="sup-status" className={`${SELECT} sm:w-40`} value={form.status} onChange={(e) => set("status")(e.target.value)}>
                  <option value="active">{tr("payables:suppliers.active")}</option><option value="inactive">{tr("payables:suppliers.inactive")}</option>
                </select>
              </div>
            )}
            {editing && (canVerify || canDelete) && <ChangeLog supplierId={editing.id} />}
            {editing && <Attachments docType="supplier" docId={editing.id} compact />}
            {error && form.name && <p className="text-xs text-destructive" role="alert">{error}</p>}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>{tr("payables:suppliers.cancel")}</Button>
            <Button onClick={handleSave} disabled={!!error || createSupplier.isPending || updateSupplier.isPending}>
              {(createSupplier.isPending || updateSupplier.isPending) ? <Loader2 className="w-4 h-4 animate-spin" /> : editing ? tr("payables:suppliers.save") : tr("payables:suppliers.create")}
            </Button>
          </DialogFooter>
        </SidePanelContent>}
      </Dialog>

      <Dialog open={!!deleting} onOpenChange={(o) => { if (!o) setDeleting(null); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader><DialogTitle>{tr("payables:suppliers.delete_title")}</DialogTitle></DialogHeader>
          <p className="text-sm text-muted-foreground">
            {tr("payables:suppliers.delete_before")} <span className="font-medium text-foreground">{deleting?.name}</span> {tr("payables:suppliers.delete_after")}
          </p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleting(null)}>{tr("payables:suppliers.cancel")}</Button>
            <Button variant="destructive" disabled={deleteSupplier.isPending}
              onClick={async () => { if (deleting) { try { await deleteSupplier.mutateAsync(deleting.id); setDeleting(null); } catch { /* déjà affiché */ } } }}>
              {deleteSupplier.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : tr("payables:suppliers.delete_action")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageShell>
  );
};

export default Suppliers;
