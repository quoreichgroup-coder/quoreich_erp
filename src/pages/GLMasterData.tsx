import { Dialog, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { SidePanelContent } from "@/components/ui/side-panel";
import { amount, LedgerList, RIGHT, text } from "@/components/ledger-grid";
import { ACCOUNT_TYPES } from "@/lib/gl-account";
import { useTenantCurrency } from "@/hooks/use-tenant-currency";

import { PageHeader } from "@/components/PageHeader";
import { useState, useMemo } from "react";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { StatusBadge } from "@/components/StatusBadge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";


import {
  ChevronDown, ChevronRight, Search, Plus, 
  Pencil, Trash2, AlertTriangle, Loader2,
} from "lucide-react";

import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { cn } from "@/lib/utils";
import { ChartOfAccountsAudit } from "@/components/ChartOfAccountsAudit";
import { GLAccountFormDialog, AttributeDefinitionsDialog } from "@/components/GLAccountForm";
import { Link } from "react-router-dom";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { codeRpc, useAccountReferences } from "@/hooks/use-account-codes";
import { useMyAccess } from "@/hooks/use-my-access";
import { ExportButtons } from "@/components/ExportButtons";
import { chartExportRows, CHART_EXPORT_COLUMNS } from "@/lib/chart-import";
import { tr } from "@/i18n";
import { formatNumber } from "@/lib/locale-format";
import { useTranslation } from "react-i18next";
import {
  useGLAccounts, useAccountBalances, buildAccountTree, categorizeAccounts,
  useCreateGLAccount, useUpdateGLAccount, type AccountWithBalance,
} from "@/hooks/use-gl-data";

const accountTypeLabel = (t: string) => ACCOUNT_TYPES.find(([v]) => v === t)?.[1] ?? t;

const fmt = (n: number) => formatNumber(n, { maximumFractionDigits: 3 });

// ── Tree Item ─────────────────────────────────────────────
function TreeItem({ account, depth = 0, selectedId, onSelect }: {
  account: AccountWithBalance; depth?: number; selectedId: string | null; onSelect: (a: AccountWithBalance) => void;
}) {
  const [open, setOpen] = useState(depth === 0);
  const hasChildren = account.children.length > 0;
  const isSelected = selectedId === account.id;

  return (
    <>
      <Button aria-expanded={hasChildren ? open : undefined} aria-pressed={isSelected} variant="ghost" type="button"
        onClick={() => { onSelect(account); if (hasChildren) setOpen(!open); }}
        className={cn(
          "w-full flex items-center justify-start gap-1.5 px-2 py-1.5 text-xs transition-colors rounded-sm",
          isSelected ? "bg-primary/10 text-primary font-medium" : "text-foreground hover:bg-muted/50"
        )}
        style={{ paddingLeft: `${8 + depth * 16}px` }}
      >
        {hasChildren ? (open ? <ChevronDown className="w-3 h-3 shrink-0 text-muted-foreground" /> : <ChevronRight className="w-3 h-3 shrink-0 text-muted-foreground" />) : <span className="w-3 shrink-0" />}
        <span className="font-mono text-[10px] text-muted-foreground shrink-0">{account.code}</span>
        <span className="truncate" title={account.name}>{account.name}</span>
        {!account.is_active && <span className="ml-auto text-[9px] px-1 py-0.5 rounded bg-muted text-muted-foreground">{tr("gl:master_data.inactif")}</span>}
      </Button>
      {open && hasChildren && account.children.map(child => (
        <TreeItem key={child.id} account={child} depth={depth + 1} selectedId={selectedId} onSelect={onSelect} />
      ))}
    </>
  );
}

export default function GLMasterData() {
  // Charge le catalogue du grand livre (suspend jusqu'au chargement) et rerend la page au changement de langue.
  useTranslation("gl");
  const currency = useTenantCurrency();
  const { data: accounts = [], isLoading } = useGLAccounts();
  const { data: balances = {} } = useAccountBalances();
  const createAccount = useCreateGLAccount();
  const updateAccount = useUpdateGLAccount();
  const { data: access } = useMyAccess();
  const canEditChart = (access?.permissions ?? []).includes("accounting.chart");
  const canExport = (access?.permissions ?? []).includes("accounting.export");
  const { data: references } = useAccountReferences();
  const [subAccount, setSubAccount] = useState<{ parent: AccountWithBalance; code: string } | null>(null);
  const nextCode = useMutation({
    mutationFn: (parent: AccountWithBalance) => codeRpc<string>("next_gl_sub_account_code", { _parent: parent.id }),
    onSuccess: (code, parent) => { setSelectedAccount(null); setSubAccount({ parent, code }); },
    onError: (e: Error) => toast.error(e.message),
  });

  const [search, setSearch] = useState("");
  const [branch, setBranch] = useState<AccountWithBalance | null>(null);
  const [selectedAccount, setSelectedAccount] = useState<AccountWithBalance | null>(null);
  const [expandedCategories, setExpandedCategories] = useState<Set<string>>(new Set(["Assets", "Liabilities", "Equity", "Revenue", "Expenses"]));
  const [showCreateDialog, setShowCreateDialog] = useState(false);
  const [showAttributes, setShowAttributes] = useState(false);
  const [editAccount, setEditAccount] = useState<AccountWithBalance | null>(null);
  const [deactivateAccount, setDeactivateAccount] = useState<AccountWithBalance | null>(null);

  const tree = useMemo(() => buildAccountTree(accounts, balances), [accounts, balances]);
  const categories = useMemo(() => categorizeAccounts(tree), [tree]);

  // Flatten for table
  const flatAccounts = useMemo(() => {
    const flat: AccountWithBalance[] = [];
    const walk = (list: AccountWithBalance[]) => { list.forEach(a => { flat.push(a); walk(a.children); }); };
    tree.forEach(a => { flat.push(a); walk(a.children); });
    return flat;
  }, [tree]);

  // L'arbre limite la liste à un compte et à ses sous-comptes ; la recherche porte sur tout le plan.
  const filteredFlat = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (q) return flatAccounts.filter(a => a.name.toLowerCase().includes(q) || a.code.includes(q));
    if (!branch) return flatAccounts;
    const inside: AccountWithBalance[] = [];
    const walk = (a: AccountWithBalance) => { inside.push(a); a.children.forEach(walk); };
    walk(branch);
    return inside;
  }, [flatAccounts, search, branch]);

  const toggleCategory = (cat: string) => {
    const next = new Set(expandedCategories);
    if (next.has(cat)) next.delete(cat);
    else next.add(cat);
    setExpandedCategories(next);
  };

  const handleDeactivate = () => {
    if (deactivateAccount) {
      updateAccount.mutate({ id: deactivateAccount.id, is_active: false });
      setDeactivateAccount(null);
    }
  };

  const totalAccounts = flatAccounts.length;
  const activeAccounts = flatAccounts.filter(a => a.is_active).length;
  const inactiveAccounts = totalAccounts - activeAccounts;

  if (isLoading) return <PageShell><div className="flex items-center justify-center py-20"><Loader2 className="w-6 h-6 animate-spin text-primary" /></div></PageShell>;

  return (
    <PageShell>
      <Breadcrumb items={[{ label: tr("gl:master_data.finance"), href: "/" }, { label: tr("gl:master_data.grand_livre"), href: "/journal" }, { label: tr("gl:master_data.plan_comptable") }]} />
      <GuidanceBanner message={tr("gl:master_data.gerez_le_plan_comptable_hierarchique_creez_modif")} />

      <PageHeader title={tr("gl:master_data.plan_comptable")} description={<p className="text-xs text-muted-foreground">{tr("gl:master_data.plan_comptable_principal")} {tr("gl:master_data.comptes_dont_actifs", { total: totalAccounts, actifs: activeAccounts })}</p>} actions={<div className="flex flex-wrap items-center gap-2">
          {canExport && <ExportButtons label={tr("gl:master_data.exporter_le_plan")} rows={chartExportRows(accounts as any[])} columns={CHART_EXPORT_COLUMNS} filename="plan-comptable" sheetName="Plan comptable" />}
          <Button variant="outline" size="sm" className="h-8 text-xs" asChild><Link to="/journal/charts?tab=import">{tr("gl:master_data.importer")}</Link></Button>
          <Button variant="outline" size="sm" className="h-8 text-xs" onClick={() => setShowAttributes(true)}>{tr("gl:master_data.attributs_personnalises")}</Button>
          <Button size="sm" className="h-8 text-xs gap-1.5" disabled={!canEditChart} title={canEditChart ? undefined : tr("gl:master_data.droit_plan_requis")} onClick={() => setShowCreateDialog(true)}><Plus className="w-3.5 h-3.5" /> {tr("gl:master_data.ajouter_un_compte")}</Button>
        </div>} />

      <ChartOfAccountsAudit />

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          { label: tr("gl:master_data.total_comptes"), value: totalAccounts, color: "text-foreground" },
          { label: tr("gl:master_data.actifs"), value: activeAccounts, color: "text-success" },
          { label: tr("gl:master_data.inactifs"), value: inactiveAccounts, color: "text-muted-foreground" },
          { label: tr("gl:master_data.avec_mouvements"), value: flatAccounts.filter(a => a.debit_total > 0 || a.credit_total > 0).length, color: "text-primary" },
        ].map(k => (
          <div key={k.label} className="bg-card rounded-lg border border-border p-3">
            <p className="text-[10px] uppercase tracking-wider text-muted-foreground font-medium">{k.label}</p>
            <p className={cn("text-xl font-semibold tabular-nums mt-1", k.color)}>{k.value}</p>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Arborescence : au téléphone et sur tablette, la recherche et les filtres de la liste la remplacent. */}
        <div className="hidden min-w-0 card-elevated xl:col-span-3 xl:block">
          <div className="max-h-[640px] overflow-y-auto p-2">
            <Button variant="ghost" type="button" aria-pressed={!branch} onClick={() => setBranch(null)}
              className={cn("w-full justify-start px-2 py-1.5 text-xs", !branch && "bg-primary/10 font-medium text-primary")}>{tr("gl:master_data.tous_les_comptes")}</Button>
            {categories.map(cat => (
              <div key={cat.category} className="mb-1">
                <Button aria-expanded={expandedCategories.has(cat.category)} variant="ghost" type="button" onClick={() => toggleCategory(cat.category)}
                  className="h-auto w-full flex items-center gap-1.5 whitespace-normal px-2 py-2 text-left text-[11px] font-semibold uppercase tracking-wider text-muted-foreground hover:text-foreground transition-colors">
                  {expandedCategories.has(cat.category) ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
                  <span>{cat.icon} {tr(`gl:master_data.category.${cat.category.toLowerCase()}`)}</span>
                  <span className="ml-auto text-[10px] font-normal">{cat.accounts.length}</span>
                </Button>
                {expandedCategories.has(cat.category) && cat.accounts.map(a => (
                  <TreeItem key={a.id} account={a} selectedId={branch?.id || null} onSelect={(a) => { setSearch(""); setBranch(a); }} />
                ))}
              </div>
            ))}
          </div>
        </div>

        <section aria-label={tr("gl:master_data.repertoire_des_comptes")} className="min-w-0 card-elevated xl:col-span-9">
          <div className="flex flex-wrap items-center gap-3 border-b border-border p-3">
            <h3 className="text-sm font-medium text-foreground">{tr("gl:master_data.repertoire_des_comptes")}</h3>
            <div className="relative min-w-0 flex-1 basis-56 sm:max-w-sm">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground" />
              <Input aria-label={tr("gl:master_data.rechercher")} placeholder={tr("gl:master_data.rechercher")} className="pl-8 h-8 text-xs" value={search} onChange={e => setSearch(e.target.value)} />
            </div>
            <span className="ml-auto text-[11px] text-muted-foreground">{tr("gl:master_data.nombre_de_comptes", { n: filteredFlat.length })}</span>
          </div>
          <LedgerList<AccountWithBalance> id="gl-accounts" rows={filteredFlat} scope={`${search}|${branch?.id ?? ""}`} rowKey={(a) => a.id} rowTestId="gl-account-row"
            label={tr("gl:master_data.repertoire_des_comptes")} onRow={setSelectedAccount} empty={tr("gl:master_data.aucun_compte_creez_votre_premier_compte")}
            columns={[
              { key: "code", label: tr("gl:master_data.code"), kind: "primary", cellClassName: "font-mono font-medium md:whitespace-nowrap", text: (a) => a.code,
                cell: (a) => <Button type="button" variant="link" className="h-auto min-h-11 max-w-full justify-start whitespace-normal p-0 text-left md:min-h-0 md:whitespace-nowrap" onClick={(event) => { event.stopPropagation(); setSelectedAccount(a); }}>{a.code}</Button> },
              text("name", tr("gl:master_data.nom"), (a) => a.name, { wide: true }),
              { key: "reference", label: tr("gl:numbering.reference"), text: (a) => references?.get(a.id)?.reference_code, cell: (a) => { const r = references?.get(a.id); return r?.reference_code ? <span title={r.reference_name ?? undefined} className="font-mono">{r.reference_code}</span> : "—"; } },
              text("type", tr("gl:master_data.type"), (a) => accountTypeLabel(a.account_type), { filter: "values" }),
              { key: "status", label: tr("gl:master_data.statut"), filter: "values", text: (a) => a.is_active ? tr("gl:master_data.active") : tr("gl:master_data.inactive"),
                cell: (a) => <StatusBadge status={a.is_active ? "Active" : "Inactive"} label={a.is_active ? tr("gl:master_data.active") : tr("gl:master_data.inactive")} /> },
              { ...amount<AccountWithBalance>("debit", tr("gl:master_data.debit"), (a) => a.debit_total), cell: (a) => a.debit_total ? fmt(a.debit_total) : "—" },
              { ...amount<AccountWithBalance>("credit", tr("gl:master_data.credit"), (a) => a.credit_total), cell: (a) => a.credit_total ? fmt(a.credit_total) : "—" },
              { key: "balance", label: tr("gl:master_data.solde"), ...RIGHT, text: (a) => fmt(Math.abs(a.balance)), sort: (a) => Math.abs(a.balance), cell: (a) => <span className="font-medium">{fmt(Math.abs(a.balance))}</span> },
              { key: "actions", label: tr("gl:master_data.actions"), kind: "actions", pin: "end", cell: (a) => canEditChart && (
                <div className="flex items-center gap-1" onClick={e => e.stopPropagation()}>
                  <Button aria-label={tr("gl:master_data.modifier")} variant="ghost" type="button" size="icon" className="md:h-7 md:w-7" title={tr("gl:master_data.modifier")} onClick={() => setEditAccount(a)}><Pencil className="w-3.5 h-3.5 text-muted-foreground" /></Button>
                  {a.is_active && <Button aria-label={tr("gl:master_data.desactiver")} variant="ghost" type="button" size="icon" className="md:h-7 md:w-7" title={tr("gl:master_data.desactiver")} onClick={() => setDeactivateAccount(a)}><Trash2 className="w-3.5 h-3.5 text-muted-foreground" /></Button>}
                </div>) },
            ]} />
        </section>
      </div>

      {selectedAccount && (
        <Dialog open onOpenChange={(open) => { if (!open) setSelectedAccount(null); }}>
          <SidePanelContent size="form" readOnly>
            <DialogHeader><DialogTitle className="text-base"><span className="font-mono">{selectedAccount.code}</span> {selectedAccount.name}</DialogTitle></DialogHeader>
            <dl className="grid grid-cols-2 gap-4">
              {([[tr("gl:master_data.type"), accountTypeLabel(selectedAccount.account_type)], [tr("gl:master_data.statut"), selectedAccount.is_active ? tr("gl:master_data.actif") : tr("gl:master_data.inactif")],
                [tr("gl:master_data.total_debit"), fmt(selectedAccount.debit_total)], [tr("gl:master_data.total_credit"), fmt(selectedAccount.credit_total)]] as const).map(([k, v]) => (
                <div key={k}><dt className="text-xs text-muted-foreground">{k}</dt><dd className="text-sm font-medium tabular-nums">{v}</dd></div>))}
              {references?.get(selectedAccount.id) && <div className="col-span-2"><dt className="text-xs text-muted-foreground">{tr("gl:numbering.reference_long")}</dt>
                <dd className="text-sm" data-testid="account-reference">{[references.get(selectedAccount.id)!.reference_code, references.get(selectedAccount.id)!.reference_name].filter(Boolean).join(" ") || "—"}
                  <span className="text-xs text-muted-foreground"> ({tr("gl:numbering.root", { root: references.get(selectedAccount.id)!.root })})</span></dd></div>}
              <div className="col-span-2 border-t border-border pt-3"><dt className="text-xs text-muted-foreground">{tr("gl:master_data.solde_net")}</dt>
                <dd className={cn("text-lg font-bold tabular-nums", selectedAccount.balance >= 0 ? "text-success" : "text-destructive")}>{fmt(selectedAccount.balance)} {currency}</dd></div>
            </dl>
            {selectedAccount.children.length > 0 && (
              <div className="border-t border-border pt-3">
                <h4 className="mb-2 text-xs text-muted-foreground">{tr("gl:master_data.sous_comptes")}{selectedAccount.children.length})</h4>
                <ul>{selectedAccount.children.map(c => (
                  <li key={c.id} className="flex gap-3 border-b border-border/50 py-1.5 text-xs"><span className="font-mono text-muted-foreground">{c.code}</span><span className="min-w-0 flex-1">{c.name}</span>
                    <span className="whitespace-nowrap font-medium tabular-nums">{fmt(Math.abs(c.balance))}</span></li>))}</ul>
              </div>
            )}
            <DialogFooter>
              {selectedAccount.is_active && canEditChart && <Button variant="outline" disabled={nextCode.isPending} onClick={() => nextCode.mutate(selectedAccount)}>{tr("gl:numbering.create_sub_account")}</Button>}
              {canEditChart && selectedAccount.is_active && <Button variant="outline" className="text-destructive" onClick={() => { setDeactivateAccount(selectedAccount); setSelectedAccount(null); }}>{tr("gl:master_data.desactiver")}</Button>}
              {canEditChart && <Button className="gap-1.5" onClick={() => { setEditAccount(selectedAccount); setSelectedAccount(null); }}><Pencil className="w-3.5 h-3.5" /> {tr("gl:master_data.modifier")}</Button>}
            </DialogFooter>
          </SidePanelContent>
        </Dialog>
      )}

      {/* Dialogs */}
      {showCreateDialog && (
        <GLAccountFormDialog open={showCreateDialog} onClose={() => setShowCreateDialog(false)}
          account={null} accounts={flatAccounts} mode="create" onCreate={createAccount} onUpdate={updateAccount} />
      )}
      {subAccount && (
        <GLAccountFormDialog open onClose={() => setSubAccount(null)} account={null} subAccountOf={subAccount}
          accounts={flatAccounts} mode="create" onCreate={createAccount} onUpdate={updateAccount} />
      )}
      {editAccount && (
        <GLAccountFormDialog open={!!editAccount} onClose={() => setEditAccount(null)}
          account={editAccount} accounts={flatAccounts} mode="edit" onCreate={createAccount} onUpdate={updateAccount} />
      )}
      <AttributeDefinitionsDialog open={showAttributes} onClose={() => setShowAttributes(false)} />
      <AlertDialog open={!!deactivateAccount} onOpenChange={() => setDeactivateAccount(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="text-sm flex items-center gap-2"><AlertTriangle className="w-4 h-4 text-destructive" />{tr("gl:master_data.desactiver_le_compte")}</AlertDialogTitle>
            <AlertDialogDescription className="text-xs space-y-2">
              <p>{tr("gl:master_data.vous_allez_desactiver_le_compte")} <span className="font-medium text-foreground">{deactivateAccount?.code} — {deactivateAccount?.name}</span>.</p>
              <div className="bg-muted/50 rounded p-3 space-y-1">
                <p>{tr("gl:master_data.les_ecritures_futures_seront_bloquees")}</p>
                <p>{tr("gl:master_data.les_ecritures_existantes_sont_conservees")}</p>
                <p>{tr("gl:master_data.le_compte_sera_masque_dans_les_formulaires")}</p>
              </div>
              {deactivateAccount && Math.abs(deactivateAccount.balance) > 0 && (
                <p className="text-destructive font-medium">{tr("gl:master_data.ce_compte_a_un_solde_de")} {fmt(Math.abs(deactivateAccount.balance))} {currency}.</p>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="text-xs">{tr("gl:master_data.annuler")}</AlertDialogCancel>
            <AlertDialogAction className="text-xs bg-destructive hover:bg-destructive/90" onClick={handleDeactivate}>{tr("gl:master_data.confirmer")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </PageShell>
  );
}
