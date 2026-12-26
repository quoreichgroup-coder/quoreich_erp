import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Table } from "@/components/ui/table";
import { PageHeader } from "@/components/PageHeader";
import { useState } from "react";
import { ExportMenu } from "@/components/ExportMenu";
import { exportTable } from "@/lib/table-export";
import { FinancialStatementPanel } from "@/components/FinancialStatementPanel";
import { AnnexNotesPanel } from "@/components/AnnexNotesPanel";
import { RequireModule } from "@/components/RequireModule";
import { GlVatReturn } from "@/components/GlVatReturn";
import { GLAutomationBaseline } from "@/components/GLAutomationBaseline";
import { BalanceSheetPanel, IncomeStatementPanel } from "@/components/GLAccountStatements";
import { GeneralBalancePanel, GeneralLedgerPanel } from "@/components/GLBooks";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

import { fiscalStart } from "@/lib/gl-books";
import { TrendingUp, Download, Scale, Layers, Loader2, Activity, FileText, BookOpen, Receipt, Gauge } from "lucide-react";
import { cn } from "@/lib/utils";
import { useFiscalStartMonth } from "@/hooks/use-gl-books";
import { useGLSig } from "@/hooks/use-gl-data";
import { useTenantCurrency } from "@/hooks/use-tenant-currency";

import { tr } from "@/i18n";
import { formatNumber, localIsoDate } from "@/lib/locale-format";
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

export default function GLReporting() {
  // Charge le catalogue du grand livre (suspend jusqu'au chargement) et rerend la page au changement de langue.
  useTranslation("gl");
  const [activeTab, setActiveTab] = useState("trial");

  // Période (AAAA-MM) : null = valeur par défaut, de l'ouverture de l'exercice en cours au mois en cours ; "" = champ vidé.
  const startMonth = useFiscalStartMonth();
  const [fromChoice, setFromChoice] = useState<string | null>(null);
  const [toChoice, setToChoice] = useState<string | null>(null);
  const today = localIsoDate();
  const from = fromChoice ?? (startMonth.data ? fiscalStart(today, startMonth.data).slice(0, 7) : "");
  const to = toChoice ?? today.slice(0, 7);
  const period = { from, to, loading: fromChoice === null && startMonth.isPending };

  return (
    <PageShell>
      <Breadcrumb items={[{ label: tr("gl:reporting.finance") }, { label: tr("gl:reporting.grand_livre"), href: "/journal" }, { label: tr("gl:reporting.rapports") }]} />
      <PageHeader title={tr("gl:reporting.rapports_du_grand_livre")} />
      <GuidanceBanner title={tr("gl:reporting.rapports_du_grand_livre")} description={tr("gl:reporting.editions_legales_balance_generale_a_six_colonnes")} />

      <div className="flex flex-wrap items-end gap-3 bg-card border border-border rounded-lg p-3">
        <label className="block space-y-1">
          <span className="text-[10px] uppercase tracking-wider text-muted-foreground">{tr("gl:reporting.periode_debut")}</span>
          <Input type="month" value={from} onChange={(e) => setFromChoice(e.target.value)} className="h-11 sm:h-8 text-base sm:text-xs w-40 max-w-full" />
        </label>
        <label className="block space-y-1">
          <span className="text-[10px] uppercase tracking-wider text-muted-foreground">{tr("gl:reporting.periode_fin")}</span>
          <Input type="month" value={to} onChange={(e) => setToChoice(e.target.value)} className="h-11 sm:h-8 text-base sm:text-xs w-40 max-w-full" />
        </label>
        <Button size="sm" variant="ghost" className="h-11 sm:h-8 text-xs" onClick={() => { setFromChoice(null); setToChoice(null); }}>{tr("gl:reporting.reinitialiser")}</Button>
        <span className="text-xs text-muted-foreground sm:ml-auto max-w-md">{tr("gl:reporting.period_scope")}</span>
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

      <TabsContent value="pnl">{activeTab === "pnl" && <IncomeStatementPanel period={period} />}</TabsContent>
      <TabsContent value="balance">{activeTab === "balance" && <BalanceSheetPanel period={period} />}</TabsContent>

      {/* ═══ SIG (SYSCOHADA) ═══ */}
      <TabsContent value="sig">{activeTab === "sig" && (<RequireModule module="Reporting">
        {!period.loading && <SigPanel fromPeriod={from} toPeriod={to} />}
      </RequireModule>)}</TabsContent>

      </Tabs>
    </PageShell>
  );
}

/** Soldes intermédiaires de gestion : lus seulement à l'ouverture de l'onglet. */
function SigPanel({ fromPeriod, toPeriod }: { fromPeriod: string; toPeriod: string }) {
  const currency = useTenantCurrency();
  const { data: sigRows = [], isLoading: loadingSig } = useGLSig(fromPeriod || undefined, toPeriod || undefined);

  return (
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
                <ExportMenu size="sm" variant="outline" className="h-11 sm:h-8 text-xs gap-1" data-testid="btn-export-gl-3" onPick={(f) => exportTable(f, sigRows.map(r => ({ ...r })), [{ key: "period", header: tr("gl:reporting.periode") }, { key: "chiffre_affaires", header: tr("gl:reporting.chiffre_d_affaires_currency", { currency: currency }) }, { key: "marge_commerciale", header: tr("gl:reporting.marge_commerciale") }, { key: "valeur_ajoutee", header: tr("gl:reporting.valeur_ajoutee_3") }, { key: "ebe", header: tr("gl:reporting.excedent_brut_d_exploitation") }, { key: "resultat_exploitation", header: tr("gl:reporting.resultat_d_exploitation_2") }, { key: "resultat_net", header: tr("gl:reporting.resultat_net_2") }], "soldes-intermediaires-de-gestion", tr("gl:reporting.soldes_intermediaires_de_gestion_currency", { currency: currency }))}><Download className="w-3 h-3" />{tr("gl:reporting.exporter")}</ExportMenu>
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
  );
}
