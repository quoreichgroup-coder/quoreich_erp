import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Table } from "@/components/ui/table";
import { PageHeader } from "@/components/PageHeader";
import { useState, useMemo } from "react";
import { ExportMenu } from "@/components/ExportMenu";
import { exportTable } from "@/lib/table-export";
import { FinancialStatementPanel } from "@/components/FinancialStatementPanel";
import { AnnexNotesPanel } from "@/components/AnnexNotesPanel";
import { RequireModule } from "@/components/RequireModule";
import { GlVatReturn } from "@/components/GlVatReturn";
import { GLAutomationBaseline } from "@/components/GLAutomationBaseline";
import { GeneralBalancePanel, GeneralLedgerPanel } from "@/components/GLBooks";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

import { exportToCSV } from "@/lib/csv-export";
import { TrendingUp, Download, Scale, Layers, Loader2, Activity, FileText, BookOpen, Receipt, Gauge } from "lucide-react";
import { cn } from "@/lib/utils";
import { useGLAccounts, useAccountBalances, useGLSig } from "@/hooks/use-gl-data";
import { useTenantCurrency } from "@/hooks/use-tenant-currency";

import { tr } from "@/i18n";
import { formatDate, formatNumber } from "@/lib/locale-format";
import { useTranslation } from "react-i18next";
import { lazyValue } from "@/i18n/lazy-value";
const tabs = lazyValue(() => ([
  { id: "trial", label: tr("gl:reporting.balance_generale"), icon: Scale },
  { id: "ledger", label: tr("gl:reporting.grand_livre"), icon: BookOpen },
  { id: "pnl", label: tr("gl:reporting.compte_de_resultat"), icon: TrendingUp },
  { id: "balance", label: tr("gl:reporting.bilan"), icon: Layers },
  { id: "sig", label: "SIG (SYSCOHADA)", icon: Activity },
  { id: "statements", label: tr("gl:reporting.etats_syscohada_rubriques"), icon: Layers },
  { id: "annex", label: tr("gl:reporting.notes_annexes"), icon: FileText },
  { id: "vat", label: tr("gl:reporting.declaration_de_tva"), icon: Receipt },
  { id: "automation", label: tr("gl:automation.tab"), icon: Gauge },
]));

const fmt = (n: number) => formatNumber(Number(n || 0), { maximumFractionDigits: 3 });

type AccountRow = { code: string; name: string; type: string; debit: number; credit: number; balance: number };

export default function GLReporting() {
  // Charge le catalogue du grand livre (suspend jusqu'au chargement) et rerend la page au changement de langue.
  useTranslation("gl");
  const { data: accounts = [], isLoading: loadingAccounts } = useGLAccounts();
  const { data: balances = {}, isLoading: loadingBalances } = useAccountBalances();
  const [activeTab, setActiveTab] = useState("trial");
  const currency = useTenantCurrency();
  const editedOn = formatDate(new Date().toISOString());

  // Period filter (YYYY-MM)
  const currentMonth = new Date().toISOString().slice(0, 7);
  const [fromPeriod, setFromPeriod] = useState<string>("");
  const [toPeriod, setToPeriod] = useState<string>(currentMonth);
  const { data: sigRows = [], isLoading: loadingSig } = useGLSig(fromPeriod || undefined, toPeriod || undefined);

  const rows: AccountRow[] = useMemo(() => {
    return accounts.map(a => {
      const b = balances[a.id] || { debit: 0, credit: 0 };
      return { code: a.code, name: a.name, type: a.account_type, debit: b.debit, credit: b.credit, balance: b.debit - b.credit };
    }).sort((a, b) => a.code.localeCompare(b.code));
  }, [accounts, balances]);

  const totalDebit = rows.reduce((s, r) => s + r.debit, 0);
  const totalCredit = rows.reduce((s, r) => s + r.credit, 0);

  // P&L: revenue & expense accounts
  const revenueRows = rows.filter(r => r.type.toLowerCase().includes("revenue"));
  const expenseRows = rows.filter(r => r.type.toLowerCase().includes("expense"));
  const totalRevenue = revenueRows.reduce((s, r) => s + r.credit - r.debit, 0);
  const totalExpenses = expenseRows.reduce((s, r) => s + r.debit - r.credit, 0);
  const netIncome = totalRevenue - totalExpenses;

  // Balance Sheet: asset, liability, equity accounts
  const assetRows = rows.filter(r => r.type.toLowerCase().includes("asset"));
  const liabilityRows = rows.filter(r => r.type.toLowerCase().includes("liability"));
  const equityRows = rows.filter(r => r.type.toLowerCase() === "equity");
  const totalAssets = assetRows.reduce((s, r) => s + r.debit - r.credit, 0);
  const totalLiabilities = liabilityRows.reduce((s, r) => s + r.credit - r.debit, 0);
  const totalEquity = equityRows.reduce((s, r) => s + r.credit - r.debit, 0);

  const isLoading = loadingAccounts || loadingBalances;

  if (isLoading) return <PageShell><div className="flex items-center justify-center py-20"><Loader2 className="w-6 h-6 animate-spin text-primary" /></div></PageShell>;

  return (
    <PageShell>
      <Breadcrumb items={[{ label: tr("gl:reporting.finance") }, { label: tr("gl:reporting.grand_livre"), href: "/journal" }, { label: tr("gl:reporting.rapports") }]} />
      <PageHeader title={tr("gl:reporting.rapports_du_grand_livre")} />
      <GuidanceBanner title={tr("gl:reporting.rapports_du_grand_livre")} description={tr("gl:reporting.editions_legales_balance_generale_a_six_colonnes")} />

      <div className="flex flex-wrap items-end gap-3 bg-card border border-border rounded-lg p-3">
        <label className="block space-y-1">
          <span className="text-[10px] uppercase tracking-wider text-muted-foreground">{tr("gl:reporting.periode_debut")}</span>
          <Input type="month" value={fromPeriod} onChange={(e) => setFromPeriod(e.target.value)} className="h-8 text-xs w-36" />
        </label>
        <label className="block space-y-1">
          <span className="text-[10px] uppercase tracking-wider text-muted-foreground">{tr("gl:reporting.periode_fin")}</span>
          <Input type="month" value={toPeriod} onChange={(e) => setToPeriod(e.target.value)} className="h-8 text-xs w-36" />
        </label>
        <Button size="sm" variant="ghost" className="h-8 text-xs" onClick={() => { setFromPeriod(""); setToPeriod(""); }}>{tr("gl:reporting.reinitialiser")}</Button>
        <span className="text-[10px] text-muted-foreground ml-auto">{tr("gl:reporting.filtre_actif_uniquement_sur_l_onglet_sig")}</span>
      </div>

      <Tabs value={activeTab} onValueChange={(value) => setActiveTab(value as typeof activeTab)} className="min-w-0 space-y-4">
      <TabsList aria-label={tr("gl:reporting.vues_du_module")} className="flex gap-1 border-b border-border overflow-x-auto max-w-full">
        {tabs.map(t => (
          <TabsTrigger value={t.id} key={t.id}
            className={cn("flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap",
              activeTab === t.id ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground")}>
            <t.icon className="w-3.5 h-3.5" />{t.label}
          </TabsTrigger>
        ))}
      </TabsList>

      <TabsContent value="statements">{activeTab === "statements" && <RequireModule module="Reporting"><FinancialStatementPanel /></RequireModule>}</TabsContent>
      <TabsContent value="annex">{activeTab === "annex" && <RequireModule module="Reporting"><AnnexNotesPanel /></RequireModule>}</TabsContent>
      <TabsContent value="vat">{activeTab === "vat" && <GlVatReturn />}</TabsContent>
      <TabsContent value="automation">{activeTab === "automation" && <GLAutomationBaseline />}</TabsContent>

      <TabsContent value="trial">{activeTab === "trial" && <GeneralBalancePanel />}</TabsContent>
      <TabsContent value="ledger">{activeTab === "ledger" && <GeneralLedgerPanel />}</TabsContent>

      {/* ═══ P&L ═══ */}
      <TabsContent value="pnl">{activeTab === "pnl" && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
            {[
              { label: tr("gl:reporting.total_produits"), value: totalRevenue, positive: true },
              { label: tr("gl:reporting.total_charges"), value: totalExpenses, positive: false },
              { label: tr("gl:reporting.resultat_net"), value: netIncome, positive: netIncome >= 0 },
            ].map(k => (
              <div key={k.label} className="bg-card border border-border rounded-lg p-3">
                <div className="text-[10px] text-muted-foreground uppercase tracking-wider">{k.label}</div>
                <div className={cn("text-lg font-semibold tabular-nums mt-1", k.positive ? "text-success" : "text-foreground")}>{fmt(k.value)} <span className="text-xs font-normal text-muted-foreground">{currency}</span></div>
              </div>
            ))}
          </div>
          <div className="bg-card border border-border rounded-lg">
            <div className="p-3 border-b border-border flex flex-wrap justify-between">
              <h3 className="text-sm font-semibold text-foreground">{tr("gl:reporting.compte_de_resultat")}</h3>
              <ExportMenu size="sm" variant="outline" className="h-7 text-xs gap-1" data-testid="btn-export-gl-1" onPick={(f) => exportTable(f, [...revenueRows.filter(r => r.credit - r.debit !== 0).map(r => ({ section: tr("gl:reporting.produits"), code: r.code, name: r.name, montant: r.credit - r.debit })), ...expenseRows.filter(r => r.debit - r.credit !== 0).map(r => ({ section: tr("gl:reporting.charges"), code: r.code, name: r.name, montant: r.debit - r.credit })), { section: tr("gl:reporting.resultat_net_2"), code: "", name: "", montant: netIncome }], [{ key: "section", header: tr("gl:reporting.rubrique") }, { key: "code", header: tr("gl:reporting.compte") }, { key: "name", header: tr("gl:reporting.libelle") }, { key: "montant", header: tr("gl:reporting.montant_currency", { currency: currency }) }], "compte-de-resultat-par-comptes", tr("gl:reporting.compte_de_resultat_par_comptes_au_editedon", { editedOn: editedOn }))}><Download className="w-3 h-3" />{tr("gl:reporting.exporter")}</ExportMenu>
            </div>
            <Table aria-label={tr("gl:reporting.compte_de_resultat")} className="w-full text-xs">
              <thead><tr className="border-b border-border bg-muted/30">
                {[tr("gl:reporting.compte"), tr("gl:reporting.libelle"), tr("gl:reporting.montant_currency", { currency: currency })].map(h => (
                  <th key={h} className="px-3 py-2 text-left font-medium text-muted-foreground">{h}</th>
                ))}
              </tr></thead>
              <tbody>
                {revenueRows.length > 0 && (
                  <>
                    <tr className="bg-muted/20"><td className="px-3 py-2 font-semibold" colSpan={3}>{tr("gl:reporting.produits")}</td></tr>
                    {revenueRows.filter(r => r.credit - r.debit !== 0).map(r => (
                      <tr key={r.code} className="border-b border-border hover:bg-muted/10">
                        <td className="px-3 py-2 pl-6 font-mono">{r.code}</td>
                        <td className="px-3 py-2">{r.name}</td>
                        <td className="px-3 py-2 text-right font-mono text-success">{fmt(r.credit - r.debit)}</td>
                      </tr>
                    ))}
                    <tr className="bg-muted/30 font-semibold"><td className="px-3 py-2" colSpan={2}>{tr("gl:reporting.total_produits")}</td><td className="px-3 py-2 text-right font-mono text-success">{fmt(totalRevenue)}</td></tr>
                  </>
                )}
                {expenseRows.length > 0 && (
                  <>
                    <tr className="bg-muted/20"><td className="px-3 py-2 font-semibold" colSpan={3}>{tr("gl:reporting.charges")}</td></tr>
                    {expenseRows.filter(r => r.debit - r.credit !== 0).map(r => (
                      <tr key={r.code} className="border-b border-border hover:bg-muted/10">
                        <td className="px-3 py-2 pl-6 font-mono">{r.code}</td>
                        <td className="px-3 py-2">{r.name}</td>
                        <td className="px-3 py-2 text-right font-mono">{fmt(r.debit - r.credit)}</td>
                      </tr>
                    ))}
                    <tr className="bg-muted/30 font-semibold"><td className="px-3 py-2" colSpan={2}>{tr("gl:reporting.total_charges")}</td><td className="px-3 py-2 text-right font-mono">{fmt(totalExpenses)}</td></tr>
                  </>
                )}
                <tr className="bg-primary/5 font-bold border-t-2 border-primary/20">
                  <td className="px-3 py-2.5" colSpan={2}>{tr("gl:reporting.resultat_net")}</td>
                  <td className={cn("px-3 py-2.5 text-right font-mono", netIncome >= 0 ? "text-success" : "text-destructive")}>{fmt(netIncome)}</td>
                </tr>
              </tbody>
            </Table>
          </div>
        </div>
      )}</TabsContent>

      {/* ═══ BALANCE SHEET ═══ */}
      <TabsContent value="balance">{activeTab === "balance" && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {[
              { label: tr("gl:reporting.total_actif"), value: totalAssets },
              { label: tr("gl:reporting.total_passif"), value: totalLiabilities },
              { label: tr("gl:reporting.capitaux_propres"), value: totalEquity },
            ].map(k => (
              <div key={k.label} className="bg-card border border-border rounded-lg p-3">
                <div className="text-[10px] text-muted-foreground uppercase tracking-wider">{k.label}</div>
                <div className="text-lg font-semibold tabular-nums mt-1">{fmt(k.value)} <span className="text-xs font-normal text-muted-foreground">{currency}</span></div>
              </div>
            ))}
          </div>
          <div className="bg-card border border-border rounded-lg">
            <div className="p-3 border-b border-border flex flex-wrap justify-between">
              <h3 className="text-sm font-semibold text-foreground">{tr("gl:reporting.bilan")}</h3>
              <ExportMenu size="sm" variant="outline" className="h-7 text-xs gap-1" data-testid="btn-export-gl-2" onPick={(f) => exportTable(f, [...assetRows.filter(r => r.balance !== 0).map(r => ({ section: tr("gl:reporting.actif"), code: r.code, name: r.name, solde: r.debit - r.credit })), ...liabilityRows.filter(r => r.balance !== 0).map(r => ({ section: tr("gl:reporting.passif"), code: r.code, name: r.name, solde: r.credit - r.debit })), ...equityRows.filter(r => r.balance !== 0).map(r => ({ section: tr("gl:reporting.capitaux_propres_2"), code: r.code, name: r.name, solde: r.credit - r.debit }))], [{ key: "section", header: tr("gl:reporting.rubrique") }, { key: "code", header: tr("gl:reporting.compte") }, { key: "name", header: tr("gl:reporting.libelle") }, { key: "solde", header: tr("gl:reporting.solde_currency", { currency: currency }) }], "bilan-par-comptes", tr("gl:reporting.bilan_par_comptes_au_editedon", { editedOn: editedOn }))}><Download className="w-3 h-3" />{tr("gl:reporting.exporter")}</ExportMenu>
            </div>
            <Table aria-label={tr("gl:reporting.bilan")} className="w-full text-xs">
              <thead><tr className="border-b border-border bg-muted/30">
                {[tr("gl:reporting.compte"), tr("gl:reporting.libelle"), tr("gl:reporting.solde_currency", { currency: currency })].map(h => (
                  <th key={h} className="px-3 py-2 text-left font-medium text-muted-foreground">{h}</th>
                ))}
              </tr></thead>
              <tbody>
                <tr className="bg-muted/20"><td className="px-3 py-2 font-semibold" colSpan={3}>{tr("gl:reporting.actif")}</td></tr>
                {assetRows.filter(r => r.balance !== 0).map(a => (
                  <tr key={a.code} className="border-b border-border hover:bg-muted/10">
                    <td className="px-3 py-2 pl-6 font-mono">{a.code}</td>
                    <td className="px-3 py-2">{a.name}</td>
                    <td className="px-3 py-2 text-right font-mono">{fmt(a.debit - a.credit)}</td>
                  </tr>
                ))}
                <tr className="bg-muted/30 font-semibold"><td className="px-3 py-2" colSpan={2}>{tr("gl:reporting.total_actif")}</td><td className="px-3 py-2 text-right font-mono">{fmt(totalAssets)}</td></tr>

                <tr className="bg-muted/20"><td className="px-3 py-2 font-semibold" colSpan={3}>{tr("gl:reporting.passif")}</td></tr>
                {liabilityRows.filter(r => r.balance !== 0).map(l => (
                  <tr key={l.code} className="border-b border-border hover:bg-muted/10">
                    <td className="px-3 py-2 pl-6 font-mono">{l.code}</td>
                    <td className="px-3 py-2">{l.name}</td>
                    <td className="px-3 py-2 text-right font-mono">{fmt(l.credit - l.debit)}</td>
                  </tr>
                ))}
                <tr className="bg-muted/30 font-semibold"><td className="px-3 py-2" colSpan={2}>{tr("gl:reporting.total_passif")}</td><td className="px-3 py-2 text-right font-mono">{fmt(totalLiabilities)}</td></tr>

                <tr className="bg-muted/20"><td className="px-3 py-2 font-semibold" colSpan={3}>{tr("gl:reporting.capitaux_propres")}</td></tr>
                {equityRows.filter(r => r.balance !== 0).map(e => (
                  <tr key={e.code} className="border-b border-border hover:bg-muted/10">
                    <td className="px-3 py-2 pl-6 font-mono">{e.code}</td>
                    <td className="px-3 py-2">{e.name}</td>
                    <td className="px-3 py-2 text-right font-mono">{fmt(e.credit - e.debit)}</td>
                  </tr>
                ))}
                <tr className="bg-muted/30 font-semibold"><td className="px-3 py-2" colSpan={2}>{tr("gl:reporting.total_capitaux_propres")}</td><td className="px-3 py-2 text-right font-mono">{fmt(totalEquity)}</td></tr>

                <tr className={cn("font-semibold border-t-2", totalAssets === totalLiabilities + totalEquity + netIncome ? "text-success bg-success/5" : "text-destructive bg-destructive/5")}>
                  <td className="px-3 py-2.5" colSpan={3}>
                    {totalAssets === totalLiabilities + totalEquity + netIncome
                      ? tr("gl:reporting.equilibre_actif_passif_capitaux_propres_resultat")
                      : tr("gl:reporting.actif_v0_passif_cp_resultat_v1", { v0: fmt(totalAssets), v1: fmt(totalLiabilities + totalEquity + netIncome) })}
                  </td>
                </tr>
              </tbody>
            </Table>
          </div>
        </div>
      )}</TabsContent>

      {/* ═══ SIG (SYSCOHADA) ═══ */}
      <TabsContent value="sig">{activeTab === "sig" && (<RequireModule module="Reporting">
        <div className="space-y-4">
          {loadingSig ? (
            <div className="flex items-center justify-center py-12"><Loader2 className="w-5 h-5 animate-spin text-primary" /></div>
          ) : (() => {
            const totals = sigRows.reduce((acc, r) => ({
              ventes: acc.ventes + Number(r.ventes || 0),
              chiffre_affaires: acc.chiffre_affaires + Number(r.chiffre_affaires || 0),
              marge_commerciale: acc.marge_commerciale + Number(r.marge_commerciale || 0),
              valeur_ajoutee: acc.valeur_ajoutee + Number(r.valeur_ajoutee || 0),
              ebe: acc.ebe + Number(r.ebe || 0),
              resultat_exploitation: acc.resultat_exploitation + Number(r.resultat_exploitation || 0),
              resultat_net: acc.resultat_net + Number(r.resultat_net || 0),
              achats_consommes: acc.achats_consommes + Number(r.achats_consommes || 0),
              services_ext: acc.services_ext + Number(r.services_ext || 0),
              impots_taxes: acc.impots_taxes + Number(r.impots_taxes || 0),
              charges_personnel: acc.charges_personnel + Number(r.charges_personnel || 0),
              dotations: acc.dotations + Number(r.dotations || 0),
            }), {
              ventes: 0, chiffre_affaires: 0, marge_commerciale: 0, valeur_ajoutee: 0, ebe: 0,
              resultat_exploitation: 0, resultat_net: 0, achats_consommes: 0, services_ext: 0,
              impots_taxes: 0, charges_personnel: 0, dotations: 0,
            });

            const sigLines = [
              { label: tr("gl:reporting.chiffre_d_affaires"), value: totals.chiffre_affaires, highlight: true },
              { label: tr("gl:reporting.achats_consommes"), value: -totals.achats_consommes },
              { label: tr("gl:reporting.marge_commerciale_brute"), value: totals.marge_commerciale, sub: true },
              { label: tr("gl:reporting.services_exterieurs"), value: -totals.services_ext },
              { label: tr("gl:reporting.valeur_ajoutee"), value: totals.valeur_ajoutee, sub: true },
              { label: tr("gl:reporting.impots_taxes"), value: -totals.impots_taxes },
              { label: tr("gl:reporting.charges_de_personnel"), value: -totals.charges_personnel },
              { label: tr("gl:reporting.excedent_brut_d_exploitation_ebe"), value: totals.ebe, sub: true },
              { label: tr("gl:reporting.dotations_aux_amortissements"), value: -totals.dotations },
              { label: tr("gl:reporting.resultat_d_exploitation"), value: totals.resultat_exploitation, sub: true },
              { label: tr("gl:reporting.resultat_net_de_l_exercice"), value: totals.resultat_net, highlight: true },
            ];

            return (
              <>
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                  {[
                    { label: tr("gl:reporting.chiffre_d_affaires"), v: totals.chiffre_affaires },
                    { label: tr("gl:reporting.valeur_ajoutee_2"), v: totals.valeur_ajoutee },
                    { label: "EBE", v: totals.ebe },
                    { label: tr("gl:reporting.resultat_net"), v: totals.resultat_net, pos: totals.resultat_net >= 0 },
                  ].map(k => (
                    <div key={k.label} className="bg-card border border-border rounded-lg p-3">
                      <div className="text-[10px] text-muted-foreground uppercase tracking-wider">{k.label}</div>
                      <div className={cn("text-lg font-semibold tabular-nums mt-1", k.pos === false && "text-destructive", k.pos === true && "text-success")}>
                        {fmt(k.v)} <span className="text-xs font-normal text-muted-foreground">{currency}</span>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="bg-card border border-border rounded-lg">
                  <div className="p-3 border-b border-border flex flex-wrap justify-between">
                    <h3 className="text-sm font-semibold text-foreground">
                      {tr("gl:reporting.soldes_intermediaires_de_gestion")} {fromPeriod || toPeriod ? `(${fromPeriod || "—"} → ${toPeriod || "—"})` : tr("gl:reporting.toutes_periodes")}
                    </h3>
                    <ExportMenu size="sm" variant="outline" className="h-7 text-xs gap-1" data-testid="btn-export-gl-3" onPick={(f) => exportTable(f, sigRows.map(r => ({ ...r })), [{ key: "period", header: tr("gl:reporting.periode") }, { key: "chiffre_affaires", header: tr("gl:reporting.chiffre_d_affaires_currency", { currency: currency }) }, { key: "marge_commerciale", header: tr("gl:reporting.marge_commerciale") }, { key: "valeur_ajoutee", header: tr("gl:reporting.valeur_ajoutee_3") }, { key: "ebe", header: tr("gl:reporting.excedent_brut_d_exploitation") }, { key: "resultat_exploitation", header: tr("gl:reporting.resultat_d_exploitation_2") }, { key: "resultat_net", header: tr("gl:reporting.resultat_net_2") }], "soldes-intermediaires-de-gestion", tr("gl:reporting.soldes_intermediaires_de_gestion_currency", { currency: currency }))}><Download className="w-3 h-3" />{tr("gl:reporting.exporter")}</ExportMenu>
                  </div>
                  <Table aria-label={tr("gl:reporting.soldes_intermediaires_de_gestion")} className="w-full text-xs">
                    <tbody>
                      {sigLines.map((row, i) => (
                        <tr key={i} className={cn("border-b border-border", row.highlight && "bg-primary/5 font-bold", row.sub && "bg-muted/30 font-semibold")}>
                          <td className="px-3 py-2">{row.label}</td>
                          <td className={cn("px-3 py-2 text-right font-mono tabular-nums",
                            row.value < 0 && !row.label.startsWith("−") ? "text-destructive" : "")}>
                            {fmt(row.value)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </Table>
                </div>

                {sigRows.length > 1 && (
                  <div className="bg-card border border-border rounded-lg">
                    <div className="p-3 border-b border-border"><h3 className="text-sm font-semibold text-foreground">{tr("gl:reporting.detail_mensuel")}</h3></div>
                    <div className="overflow-x-auto">
                      <Table aria-label={tr("gl:reporting.detail_mensuel")} className="w-full text-xs">
                        <thead><tr className="border-b border-border bg-muted/30">
                          {[tr("gl:reporting.periode"), "CA", tr("gl:reporting.marge"), "VA", "EBE", tr("gl:reporting.resultat_expl"), tr("gl:reporting.resultat_net")].map(h => (
                            <th key={h} className="px-3 py-2 text-left font-medium text-muted-foreground">{h}</th>
                          ))}
                        </tr></thead>
                        <tbody>
                          {sigRows.map(r => (
                            <tr key={r.period} className="border-b border-border hover:bg-muted/20">
                              <td className="px-3 py-2 font-mono font-medium">{r.period}</td>
                              <td className="px-3 py-2 text-right font-mono">{fmt(r.chiffre_affaires)}</td>
                              <td className="px-3 py-2 text-right font-mono">{fmt(r.marge_commerciale)}</td>
                              <td className="px-3 py-2 text-right font-mono">{fmt(r.valeur_ajoutee)}</td>
                              <td className="px-3 py-2 text-right font-mono">{fmt(r.ebe)}</td>
                              <td className="px-3 py-2 text-right font-mono">{fmt(r.resultat_exploitation)}</td>
                              <td className={cn("px-3 py-2 text-right font-mono", r.resultat_net >= 0 ? "text-success" : "text-destructive")}>{fmt(r.resultat_net)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </Table>
                    </div>
                  </div>
                )}

                {sigRows.length === 0 && (
                  <div className="bg-card border border-border rounded-lg p-8 text-center text-muted-foreground text-xs">
                    {tr("gl:reporting.aucune_donnee_sig_pour_la_periode_selectionnee")}
                  </div>
                )}
              </>
            );
          })()}
        </div>
      </RequireModule>)}</TabsContent>

      </Tabs>
    </PageShell>
  );
}
