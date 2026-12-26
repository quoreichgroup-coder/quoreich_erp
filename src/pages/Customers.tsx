import { PageHeader } from "@/components/PageHeader";
import { currencyChoices, useBaseCurrency, useExchangeRates } from "@/hooks/use-exchange-rates";
import { Attachments } from "@/components/Attachments";
import { useEffect, useState } from "react";
import { AccountSetSelect } from "@/components/AccountSets";
import { ExportMenu } from "@/components/ExportMenu";
import { exportTable } from "@/lib/table-export";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SidePanelContent } from "@/components/ui/side-panel";
import { SelectAllHead, SelectCell, useSelection } from "@/components/BulkSelection";
import { amount, ClearGrid, LedgerTable, text, TotalBar, useLedgerPage } from "@/components/ledger-grid";
import { useGrid } from "@/components/maintenance/common/grid";
import { ARListState } from "@/components/ARListState";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Plus, Search, Pencil, Trash2, Users, Loader2 } from "lucide-react";
import { useARGeneralSettings, useARPaymentTerms, useCustomers, useCreateCustomer, useUpdateCustomer, useDeleteCustomer, useSetCustomersStatus, type Customer } from "@/hooks/use-ar-data";
import { useTenantCurrency } from "@/hooks/use-tenant-currency";
import { formatMoney } from "@/lib/locale-format";
import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";
import { CustomerAnalyticDefaults } from "@/components/AnalyticSelectors";

const emptyForm: { name: string; email: string; phone: string; address: string; tax_id: string; status: string; credit_limit: number; payment_terms: number; account_set_id: string | null; currency: string } = { name: "", email: "", phone: "", address: "", tax_id: "", status: "active", credit_limit: 0, payment_terms: 30, account_set_id: null, currency: "" };

/** Libellé du statut ; la valeur stockée (active / inactive) ne change pas. */
const statusLabel = (s: string) => s === "active" ? tr("receivables:customers.status_active") : s === "inactive" ? tr("receivables:customers.status_inactive") : s;

const idOf = (c: Customer) => c.id;

const Customers = () => {
  useTranslation(["receivables", "maintenance"]);
  const currency = useTenantCurrency();
  const { data: customers = [], isLoading, error } = useCustomers();
  const createCustomer = useCreateCustomer();
  const baseCurrency = useBaseCurrency();
  const { data: rates = [] } = useExchangeRates();
  const { data: settings } = useARGeneralSettings();
  const { data: terms = [] } = useARPaymentTerms();
  const updateCustomer = useUpdateCustomer();
  const deleteCustomer = useDeleteCustomer();
  // Actions groupées : sélection de fiches, export, activation / désactivation.
  const setStatus = useSetCustomersStatus();

  const [search, setSearch] = useState("");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<Customer | null>(null);
  const [deletingCustomer, setDeletingCustomer] = useState<Customer | null>(null);
  const [form, setForm] = useState(emptyForm);

  const filtered = customers.filter(c =>
    c.name.toLowerCase().includes(search.toLowerCase()) ||
    (c.email || "").toLowerCase().includes(search.toLowerCase())
  );

  // Les limites de crédit sont tenues dans la devise de la société, quelle que soit la devise du client.
  const formatCurrency = (value: number) => formatMoney(value, currency);
  const sel = useSelection<Customer>(customers, idOf);
  const grid = useGrid<Customer>("ar-customers", [
    { key: "select", label: tr("receivables:transactions.col_selection"), kind: "selection", pin: "start",
      render: (c) => <SelectCell sel={sel} id={c.id} label={tr("receivables:customers.select", { name: c.name })} /> },
    text("name", tr("receivables:customers.col_name"), (c) => c.name, { kind: "primary", cellClassName: "font-medium text-foreground" }),
    text("email", tr("receivables:customers.email"), (c) => c.email, { wide: true, cellClassName: "text-muted-foreground" }),
    text("phone", tr("receivables:customers.col_phone"), (c) => c.phone, { cellClassName: "text-muted-foreground md:whitespace-nowrap" }),
    text("tax_id", tr("receivables:customers.col_tax_id"), (c) => c.tax_id, { cellClassName: "font-mono text-muted-foreground" }),
    { key: "status", label: tr("receivables:customers.col_status"), filter: "values", text: (c) => statusLabel(c.status),
      cell: (c) => <Badge variant={c.status === "active" ? "default" : "secondary"} className={c.status === "active" ? "bg-success/10 text-success hover:bg-success/10" : ""}>{statusLabel(c.status)}</Badge> },
    { ...amount<Customer>("limit", tr("receivables:customers.col_limit"), (c) => c.credit_limit || 0), cell: (c) => <span className="font-medium">{formatCurrency(c.credit_limit || 0)}</span> },
    { key: "actions", label: tr("receivables:customers.col_actions"), kind: "actions", pin: "end", headClassName: "text-right", cellClassName: "text-right",
      cell: (c) => <div className="flex items-center justify-end gap-1" onClick={(e) => e.stopPropagation()}>
        <Button variant="ghost" size="icon" className="h-11 w-11 md:h-8 md:w-8" aria-label={tr("receivables:customers.edit_label", { name: c.name })} onClick={() => openEdit(c)}>
          <Pencil className="w-4 h-4 text-muted-foreground" />
        </Button>
        <Button variant="ghost" size="icon" className="h-11 w-11 md:h-8 md:w-8" aria-label={tr("receivables:customers.delete_label", { name: c.name })} onClick={() => { setDeletingCustomer(c); setDeleteDialogOpen(true); }}>
          <Trash2 className="w-4 h-4 text-destructive" />
        </Button>
      </div> },
  ], error ? [] : filtered);
  const page = useLedgerPage(grid, search);
  // Un client masqué par la recherche ou un filtre ne reste pas dans une action groupée.
  const { clear } = sel, view = `${grid.filterKey}|${search}`;
  useEffect(() => { clear(); }, [view, clear]);

  // Une nouvelle fiche part des valeurs par défaut de la société (Paramètres → Général) ; chacune reste modifiable.
  const openCreate = () => {
    setEditingCustomer(null);
    const term = terms.find((t) => t.code === settings?.default_payment_term_code);
    const devise = settings?.default_currency;
    setForm({
      ...emptyForm, credit_limit: Number(settings?.default_credit_limit ?? 0), payment_terms: term?.days ?? emptyForm.payment_terms,
      currency: devise && devise !== baseCurrency && currencyChoices(baseCurrency, rates, null).includes(devise) ? devise : "",
    });
    setDialogOpen(true);
  };

  const openEdit = (customer: Customer) => {
    setEditingCustomer(customer);
    setForm({
      name: customer.name,
      email: customer.email || "",
      phone: customer.phone || "",
      address: customer.address || "",
      tax_id: customer.tax_id || "",
      status: customer.status as "active" | "inactive",
      credit_limit: customer.credit_limit,
      payment_terms: customer.payment_terms,
      account_set_id: customer.account_set_id ?? null,
      currency: customer.currency ?? "",
    });
    setDialogOpen(true);
  };

  const handleSave = async () => {
    if (!form.name.trim()) return;
    // Un refus (droit, verrou d'un compte de bilan…) est déjà signalé par le toast de la mutation :
    // la fiche reste ouverte, sans rejet non géré.
    try {
      if (editingCustomer) {
        await updateCustomer.mutateAsync({ id: editingCustomer.id, ...form, currency: form.currency || null });
      } else {
        await createCustomer.mutateAsync({ ...form, currency: form.currency || null } as any);
      }
      setDialogOpen(false);
    } catch {
      /* déjà affiché */
    }
  };

  const handleDelete = async () => {
    if (deletingCustomer) {
      try {
        await deleteCustomer.mutateAsync(deletingCustomer.id);
        setDeleteDialogOpen(false);
        setDeletingCustomer(null);
      } catch { /* refus déjà affiché (client référencé : le désactiver) */ }
    }
  };

  return (
    <PageShell>
      <Breadcrumb items={[{ label: tr("receivables:customers.crumb_sales") }, { label: tr("receivables:common.module"), href: "/receivables" }, { label: tr("receivables:customers.crumb_master") }]} />
      <GuidanceBanner title={tr("receivables:customers.title")} description={tr("receivables:customers.banner")} />
          <div>
            <PageHeader title={tr("receivables:customers.title")} description={<p className="text-sm text-muted-foreground">{tr("receivables:customers.subtitle")}</p>} actions={<Button onClick={openCreate} className="bg-primary hover:bg-primary/90">
                <Plus className="w-4 h-4 mr-2" /> {tr("receivables:customers.add")}
              </Button>} />

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 mb-6">
              <Card className="border border-border">
                <CardContent className="p-4">
                  <p className="text-sm text-muted-foreground">{tr("receivables:customers.kpi_count")}</p>
                  <p className="text-2xl font-bold text-foreground">{customers.length}</p>
                </CardContent>
              </Card>
              <Card className="border border-border">
                <CardContent className="p-4">
                  <p className="text-sm text-muted-foreground">{tr("receivables:customers.kpi_active")}</p>
                  <p className="text-2xl font-bold text-success">{customers.filter(c => c.status === "active").length}</p>
                </CardContent>
              </Card>
              <Card className="border border-border">
                <CardContent className="p-4">
                  <p className="text-sm text-muted-foreground">{tr("receivables:customers.kpi_limits")}</p>
                  <p className="text-2xl font-bold text-primary">{formatCurrency(customers.reduce((s, c) => s + (c.credit_limit || 0), 0))}</p>
                </CardContent>
              </Card>
            </div>

            <Card className="border border-border">
              <CardHeader className="pb-3">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <CardTitle className="text-lg flex items-center gap-2">
                    <Users className="w-5 h-5 text-primary" /> {tr("receivables:customers.directory")}
                  </CardTitle>
                  <div className="relative w-full sm:w-72">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                    <Input aria-label={tr("receivables:customers.search")} placeholder={tr("receivables:customers.search")} value={search} onChange={e => setSearch(e.target.value)} className="pl-9" />
                  </div>
                </div>
              </CardHeader>
              <CardContent className="p-0">
                {sel.chosen.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 px-4 py-2 border-b border-border bg-muted/30 text-xs" data-testid="customers-bulk-bar">
                    <span className="font-medium">{tr("receivables:customers.selected", { n: sel.chosen.length })}</span>
                    <ExportMenu size="sm" variant="outline" className="h-7 text-xs" onPick={(f) => exportTable(f,
                      sel.chosen.map((c) => ({ nom: c.name, email: c.email ?? "", telephone: c.phone ?? "",
                        identifiant_fiscal: c.tax_id ?? "", adresse: c.address ?? "", limite_credit: c.credit_limit ?? 0,
                        delai_paiement: c.payment_terms ?? "", statut: statusLabel(c.status) })),
                      [{ key: "nom", header: tr("receivables:customers.col_name") }, { key: "email", header: tr("receivables:customers.col_email") }, { key: "telephone", header: tr("receivables:customers.col_phone") },
                        { key: "identifiant_fiscal", header: tr("receivables:customers.col_tax_id") }, { key: "adresse", header: tr("receivables:customers.col_address") },
                        { key: "limite_credit", header: tr("receivables:customers.col_limit") }, { key: "delai_paiement", header: tr("receivables:customers.col_terms") },
                        { key: "statut", header: tr("receivables:customers.col_status") }], tr("receivables:customers.file_selection"), tr("receivables:customers.export_title"))}>{tr("receivables:customers.export_selection")}</ExportMenu>
                    <Button size="sm" variant="outline" className="h-7 text-xs" disabled={setStatus.isPending}
                      onClick={() => setStatus.mutate({ ids: sel.chosen.map(idOf), status: "inactive" }, { onSuccess: clear })}>{tr("receivables:customers.deactivate")}</Button>
                    <Button size="sm" variant="outline" className="h-7 text-xs" disabled={setStatus.isPending}
                      onClick={() => setStatus.mutate({ ids: sel.chosen.map(idOf), status: "active" }, { onSuccess: clear })}>{tr("receivables:customers.reactivate")}</Button>
                    <Button size="sm" variant="ghost" className="h-7 text-xs ml-auto" onClick={clear}>{tr("receivables:customers.clear_selection")}</Button>
                  </div>
                )}
                {(grid.activeFilters > 0 || grid.sorts.length > 0) && <div className="flex justify-end px-4 pb-2"><ClearGrid grid={grid} /></div>}
                <LedgerTable grid={grid} page={page} label={tr("receivables:customers.directory")} rowKey={idOf} rowTestId="customer-row" onRow={openEdit}
                  heads={{ select: <SelectAllHead sel={sel} pageIds={grid.rows.map(idOf)} label={tr("receivables:customers.select_all")} /> }}
                  empty={<ARListState loading={isLoading} error={error}>{tr("receivables:customers.none")}</ARListState>} />
                {grid.rows.length > 0 && <TotalBar testId="ar-customers-total" label={`${tr("receivables:customers.kpi_count")} : ${grid.rows.length}`}
                  values={[[tr("receivables:customers.col_limit"), formatCurrency(grid.rows.reduce((s, c) => s + (c.credit_limit || 0), 0))]]} />}
              </CardContent>
            </Card>
          </div>

      {/* Create/Edit Dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <SidePanelContent size="form">
          <DialogHeader>
            <DialogTitle>{editingCustomer ? tr("receivables:customers.edit_title") : tr("receivables:customers.new_title")}</DialogTitle>
          </DialogHeader>
          <div className="grid gap-4 py-2">
            <label className="grid gap-1.5">
              <span>{tr("receivables:customers.field_name")}</span>
              <Input value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} placeholder={tr("receivables:customers.ph_name")} />
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className="grid gap-1.5">
                <span>{tr("receivables:customers.email")}</span>
                <Input type="email" value={form.email} onChange={e => setForm(f => ({ ...f, email: e.target.value }))} placeholder={tr("receivables:customers.ph_email")} />
              </label>
              <label className="grid gap-1.5">
                <span>{tr("receivables:customers.col_phone")}</span>
                <Input value={form.phone} onChange={e => setForm(f => ({ ...f, phone: e.target.value }))} placeholder={tr("receivables:customers.ph_phone")} />
              </label>
            </div>
            <label className="grid gap-1.5">
              <span>{tr("receivables:customers.col_address")}</span>
              <Input value={form.address} onChange={e => setForm(f => ({ ...f, address: e.target.value }))} placeholder={tr("receivables:customers.ph_address")} />
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className="grid gap-1.5">
                <span>{tr("receivables:customers.col_tax_id")}</span>
                <Input value={form.tax_id} onChange={e => setForm(f => ({ ...f, tax_id: e.target.value }))} placeholder={tr("receivables:customers.ph_tax_id")} />
              </label>
              <label className="grid gap-1.5">
                <span>{tr("receivables:customers.field_limit", { currency })}</span>
                <Input type="number" value={form.credit_limit} onChange={e => setForm(f => ({ ...f, credit_limit: Number(e.target.value) }))} />
              </label>
              <label className="grid gap-1.5">
                <span>{tr("receivables:customers.field_terms")}</span>
                <Input type="number" min={0} max={365} value={form.payment_terms} onChange={e => setForm(f => ({ ...f, payment_terms: Math.max(0, Math.trunc(Number(e.target.value))) }))} />
              </label>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="customer-currency">{tr("receivables:customers.field_currency")}</Label>
              <select id="customer-currency" className="h-9 w-full min-w-0 px-3 rounded-md border border-input bg-background text-sm"
                value={form.currency || baseCurrency} onChange={(e) => setForm(f => ({ ...f, currency: e.target.value === baseCurrency ? "" : e.target.value }))}>
                {currencyChoices(baseCurrency, rates, form.currency || null).map((c) => <option key={c} value={c}>{c === baseCurrency ? tr("receivables:customers.company_currency", { currency: c }) : c}</option>)}
              </select>
              <p className="text-[11px] text-muted-foreground">{tr("receivables:customers.currency_hint")}</p>
            </div>
            <AccountSetSelect kind="customer" value={form.account_set_id} onChange={(v) => setForm(f => ({ ...f, account_set_id: v }))} />
            {/* Une section par défaut se rattache à un client existant : visible en modification seulement. */}
            {editingCustomer && <CustomerAnalyticDefaults customerId={editingCustomer.id} />}
            {editingCustomer && <Attachments docType="customer" docId={editingCustomer.id} compact />}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>{tr("receivables:customers.cancel")}</Button>
            <Button onClick={handleSave} disabled={!form.name.trim() || createCustomer.isPending || updateCustomer.isPending} className="bg-primary hover:bg-primary/90">
              {(createCustomer.isPending || updateCustomer.isPending) ? <Loader2 className="w-4 h-4 animate-spin" /> : editingCustomer ? tr("receivables:customers.save") : tr("receivables:customers.create")}
            </Button>
          </DialogFooter>
        </SidePanelContent>
      </Dialog>

      {/* Delete Confirmation */}
      <Dialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{tr("receivables:customers.delete_title")}</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            {tr("receivables:customers.delete_confirm", { name: deletingCustomer?.name ?? "" })}
          </p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteDialogOpen(false)}>{tr("receivables:customers.cancel")}</Button>
            <Button variant="destructive" onClick={handleDelete} disabled={deleteCustomer.isPending}>
              {deleteCustomer.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : tr("receivables:customers.delete")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageShell>
  );
};

export default Customers;
