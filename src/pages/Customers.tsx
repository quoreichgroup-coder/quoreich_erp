import { PageHeader } from "@/components/PageHeader";
import { currencyChoices, useBaseCurrency, useExchangeRates } from "@/hooks/use-exchange-rates";
import { Attachments } from "@/components/Attachments";
import { useState } from "react";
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
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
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

const Customers = () => {
  useTranslation("receivables");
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
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const toggle = (id: string) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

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

  // Les limites de crédit sont tenues dans la devise de la société, quelle que soit la devise du client.
  const formatCurrency = (amount: number) => formatMoney(amount, currency);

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
                {selected.size > 0 && (
                  <div className="flex flex-wrap items-center gap-2 px-4 py-2 border-b border-border bg-muted/30 text-xs" data-testid="customers-bulk-bar">
                    <span className="font-medium">{tr("receivables:customers.selected", { n: selected.size })}</span>
                    <ExportMenu size="sm" variant="outline" className="h-7 text-xs" onPick={(f) => exportTable(f,
                      customers.filter((c) => selected.has(c.id)).map((c) => ({ nom: c.name, email: c.email ?? "", telephone: c.phone ?? "",
                        identifiant_fiscal: c.tax_id ?? "", adresse: c.address ?? "", limite_credit: c.credit_limit ?? 0,
                        delai_paiement: c.payment_terms ?? "", statut: statusLabel(c.status) })),
                      [{ key: "nom", header: tr("receivables:customers.col_name") }, { key: "email", header: tr("receivables:customers.col_email") }, { key: "telephone", header: tr("receivables:customers.col_phone") },
                        { key: "identifiant_fiscal", header: tr("receivables:customers.col_tax_id") }, { key: "adresse", header: tr("receivables:customers.col_address") },
                        { key: "limite_credit", header: tr("receivables:customers.col_limit") }, { key: "delai_paiement", header: tr("receivables:customers.col_terms") },
                        { key: "statut", header: tr("receivables:customers.col_status") }], tr("receivables:customers.file_selection"), tr("receivables:customers.export_title"))}>{tr("receivables:customers.export_selection")}</ExportMenu>
                    <Button size="sm" variant="outline" className="h-7 text-xs" disabled={setStatus.isPending}
                      onClick={() => setStatus.mutate({ ids: [...selected], status: "inactive" }, { onSuccess: () => setSelected(new Set()) })}>{tr("receivables:customers.deactivate")}</Button>
                    <Button size="sm" variant="outline" className="h-7 text-xs" disabled={setStatus.isPending}
                      onClick={() => setStatus.mutate({ ids: [...selected], status: "active" }, { onSuccess: () => setSelected(new Set()) })}>{tr("receivables:customers.reactivate")}</Button>
                    <Button size="sm" variant="ghost" className="h-7 text-xs ml-auto" onClick={() => setSelected(new Set())}>{tr("receivables:customers.clear_selection")}</Button>
                  </div>
                )}
                <div className="overflow-x-auto">
                  <Table aria-label={tr("receivables:customers.directory")}>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-10">
                          <input type="checkbox" aria-label={tr("receivables:customers.select_all")} className="rounded border-input"
                            checked={filtered.length > 0 && filtered.every((c) => selected.has(c.id))}
                            onChange={(e) => setSelected(e.target.checked ? new Set(filtered.map((c) => c.id)) : new Set())} />
                        </TableHead>
                        <TableHead>{tr("receivables:customers.col_name")}</TableHead>
                        <TableHead className="hidden md:table-cell">{tr("receivables:customers.email")}</TableHead>
                        <TableHead className="hidden lg:table-cell">{tr("receivables:customers.col_phone")}</TableHead>
                        <TableHead className="hidden lg:table-cell">{tr("receivables:customers.col_tax_id")}</TableHead>
                        <TableHead>{tr("receivables:customers.col_status")}</TableHead>
                        <TableHead className="text-right">{tr("receivables:customers.col_limit")}</TableHead>
                        <TableHead className="text-right">{tr("receivables:customers.col_actions")}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {isLoading ? (
                        <TableRow>
                          <TableCell colSpan={8} className="text-center py-8">
                            <Loader2 className="w-5 h-5 animate-spin mx-auto text-muted-foreground" />
                          </TableCell>
                        </TableRow>
                      ) : error ? (
                        <TableRow>
                          <TableCell colSpan={8} role="alert" className="text-center py-8 text-destructive">{tr("receivables:common.unavailable", { message: (error as Error).message })}</TableCell>
                        </TableRow>
                      ) : filtered.length === 0 ? (
                        <TableRow>
                          <TableCell colSpan={8} className="text-center py-8 text-muted-foreground">{tr("receivables:customers.none")}</TableCell>
                        </TableRow>
                      ) : (
                        filtered.map(customer => (
                          <TableRow key={customer.id}>
                            <TableCell>
                              <input type="checkbox" aria-label={tr("receivables:customers.select", { name: customer.name })} className="rounded border-input"
                                checked={selected.has(customer.id)} onChange={() => toggle(customer.id)} />
                            </TableCell>
                            <TableCell className="font-medium text-foreground">{customer.name}</TableCell>
                            <TableCell className="hidden md:table-cell text-muted-foreground">{customer.email}</TableCell>
                            <TableCell className="hidden lg:table-cell text-muted-foreground">{customer.phone}</TableCell>
                            <TableCell className="hidden lg:table-cell font-mono text-xs text-muted-foreground">{customer.tax_id}</TableCell>
                            <TableCell>
                              <Badge variant={customer.status === "active" ? "default" : "secondary"} className={customer.status === "active" ? "bg-success/10 text-success hover:bg-success/10" : ""}>
                                {statusLabel(customer.status)}
                              </Badge>
                            </TableCell>
                            <TableCell className="text-right font-medium">{formatCurrency(customer.credit_limit || 0)}</TableCell>
                            <TableCell className="text-right">
                              <div className="flex flex-wrap items-center justify-end gap-1">
                                <Button variant="ghost" size="icon" className="h-8 w-8" aria-label={tr("receivables:customers.edit_label", { name: customer.name })} onClick={() => openEdit(customer)}>
                                  <Pencil className="w-4 h-4 text-muted-foreground" />
                                </Button>
                                <Button variant="ghost" size="icon" className="h-8 w-8" aria-label={tr("receivables:customers.delete_label", { name: customer.name })} onClick={() => { setDeletingCustomer(customer); setDeleteDialogOpen(true); }}>
                                  <Trash2 className="w-4 h-4 text-destructive" />
                                </Button>
                              </div>
                            </TableCell>
                          </TableRow>
                        ))
                      )}
                    </TableBody>
                  </Table>
                </div>
              </CardContent>
            </Card>
          </div>

      {/* Create/Edit Dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="sm:max-w-lg">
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
              <select id="customer-currency" className="h-9 px-3 rounded-md border border-input bg-background text-sm"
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
        </DialogContent>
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
