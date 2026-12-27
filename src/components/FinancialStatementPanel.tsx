import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { ExportMenu } from "@/components/ExportMenu";
import { exportTable } from "@/lib/table-export";
import { StatementDrilldown, type DrillLine } from "@/components/StatementDrilldown";
import { DocumentPrintButtons } from "@/components/DocumentDetail";
import { dateFr } from "@/lib/document-pdf";
import { useGlDocumentSettings } from "@/hooks/use-gl-books";
import { printSignatures } from "@/lib/gl-books";
import { cn } from "@/lib/utils";
import { useTenantId } from "@/hooks/use-tenant";
import { combineStatementComparison, fiscalYearStartDate, shiftStatementDate } from "@/lib/financial-statement-period";
import { apiGet, isApiEnabled } from "@/api/client";

import { tr } from "@/i18n";
import { formatNumber } from "@/lib/locale-format";
import { lazyValue } from "@/i18n/lazy-value";
import { useReportLayouts, type ReportLayout } from "@/hooks/use-report-layouts";
/*
 * États financiers par rubriques (V63, lot PC-2) : compte de résultat (TA … XI) et bilan (AD … DZ)
 * SYSCOHADA, calculés par la base à partir de règles d'affectation en données (aucun numéro de compte
 * dans l'écran ni dans le code). Les exceptions d'affectation sont propres à la société.
 */
type Line = { line_code: string; label: string; line_order: number; kind: "detail" | "total" | "cash_open" | "cash_close"; amount: number; amount_prior: number | null };
type FlowDetail = { line_code: string; account_code: string; account_name: string; side: "debit" | "credit"; amount: number };
type TenantInfo = { currency: string; fiscal_year_start: number };
type StatementData = { lines: Line[]; priorAvailable: boolean };
/** Libellés traduits des modèles livrés ; un autre modèle garde le nom donné par la base. */
const LAYOUT_LABEL: Record<string, string> = lazyValue(() => ({ CR_SYSCOHADA: tr("gl:statements.compte_de_resultat_syscohada"), BILAN_SYSCOHADA: tr("gl:statements.bilan_syscohada"), TFT_SYSCOHADA: tr("gl:statements.tableau_des_flux_de_tresorerie_syscohada") }));
const fmtAmount = (n: number) => formatNumber(n, { maximumFractionDigits: 2 });
const FILE_PREFIX: Record<ReportLayout["kind"], string> = { income: "compte-de-resultat", balance: "bilan", cashflow: "tableau-des-flux" };
const KIND_ORDER: ReportLayout["kind"][] = ["income", "balance", "cashflow"];
const labelOf = (l: ReportLayout) => LAYOUT_LABEL[l.code] ?? l.name;
const fmt = (n: number) => formatNumber(Number(n || 0), { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const year = new Date().getFullYear();

export function FinancialStatementPanel() {
  const [chosen, setLayout] = useState<string | null>(null);
  const layoutsQuery = useReportLayouts();
  const layouts = useMemo(() => [...(layoutsQuery.data ?? [])].sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || a.code.localeCompare(b.code)), [layoutsQuery.data]);
  const model = layouts.find((l) => l.code === chosen) ?? layouts[0];
  const layout = model?.code ?? "";
  // Rubriques de contrôle du tableau des flux (V422) : doivent être nulles ; détail par compte sous le tableau.
  const controls = [model?.controls.non_cash, model?.controls.unclassified, model?.controls.gap].filter(Boolean) as string[];
  const fileName = model ? `${FILE_PREFIX[model.kind]}-${layout.split("_").slice(1).join("-").toLowerCase() || layout.toLowerCase()}` : "etat";
  const [from, setFrom] = useState(`${year}-01-01`);
  const [to, setTo] = useState(new Date().toISOString().slice(0, 10));
  const [defaultPeriodSet, setDefaultPeriodSet] = useState(false);
  const [drill, setDrill] = useState<DrillLine | null>(null);
  const { data: tenantId } = useTenantId();
  const { data: settings } = useGlDocumentSettings();
  const { data: tenant } = useQuery({
    queryKey: ["financial-statement-tenant", tenantId],
    enabled: !!tenantId,
    queryFn: async () => {
      const { data, error } = isApiEnabled() ? { data: await apiGet<any>("/api/v1/gl/company"), error: null }
        : await supabase.from("tenants").select("currency, fiscal_year_start").eq("id", tenantId!).single();
      if (error) throw error;
      return data as TenantInfo;
    },
  });
  // Début d'exercice proposé une seule fois, et jamais par-dessus une date déjà saisie (réponse lente dans le nuage).
  useEffect(() => {
    if (tenant && !defaultPeriodSet) {
      setFrom(fiscalYearStartDate(new Date().toISOString().slice(0, 10), tenant.fiscal_year_start));
      setDefaultPeriodSet(true);
    }
  }, [tenant, defaultPeriodSet]);
  const isBalance = model?.kind === "balance";
  const isCashFlow = model?.kind === "cashflow";
  const priorFrom = useMemo(() => isBalance ? null : shiftStatementDate(from, -1), [isBalance, from]);
  const priorTo = useMemo(() => shiftStatementDate(to, -1), [to]);
  const { data: statement, isLoading, error } = useQuery({
    queryKey: ["financial-statement", tenantId, layout, from, to, priorFrom, priorTo],
    enabled: !!tenantId && !!layout && !!from && !!to && from <= to,
    queryFn: async (): Promise<StatementData> => {
      const journalQuery = supabase.from("journal_entries").select("id", { count: "exact", head: true })
        .eq("tenant_id", tenantId!).in("status", ["posted", "reversed"]);
      if (isBalance) journalQuery.lte("entry_date", priorTo);
      else journalQuery.gte("entry_date", priorFrom!).lte("entry_date", priorTo);
      const viaApi = async () => {
        const st = (f: string | null, t: string) => apiGet<any[]>(`/api/v1/gl/financial-statement?layout=${layout}${f ? `&from=${f}` : ""}&to=${t}`);
        const [c, p, n] = await Promise.all([st(isBalance ? null : from, to), st(priorFrom, priorTo),
          apiGet<number>(`/api/v1/gl/journal-entries/count?${isBalance ? "" : `from=${priorFrom}&`}to=${priorTo}`)]);
        return [{ data: c, error: null }, { data: p, error: null }, { count: n, error: null }] as const;
      };
      const [current, prior, history] = isApiEnabled() ? await viaApi() : await Promise.all([
        (supabase as any).rpc("financial_statement", { _layout: layout, _from: isBalance ? null : from, _to: to }),
        (supabase as any).rpc("financial_statement", { _layout: layout, _from: priorFrom, _to: priorTo }),
        journalQuery,
      ]);
      if (current.error) throw current.error;
      if (prior.error) throw prior.error;
      if (history.error) throw history.error;
      const currentLines = (current.data ?? []) as Omit<Line, "amount_prior">[];
      const priorLines = (prior.data ?? []) as Omit<Line, "amount_prior">[];
      const priorAvailable = (history.count ?? 0) > 0;
      return {
        priorAvailable,
        lines: combineStatementComparison(currentLines, priorLines, priorAvailable),
      };
    },
  });
  const lines = statement?.lines ?? [];
  const controlsOff = isCashFlow && lines.some((l) => controls.includes(l.line_code) && Math.abs(Number(l.amount)) >= 0.01);
  const { data: flowDetails } = useQuery({
    queryKey: ["cash-flow-details", tenantId, layout, from, to],
    enabled: !!tenantId && isCashFlow && controlsOff,
    retry: false,
    queryFn: async (): Promise<FlowDetail[]> => {
      if (isApiEnabled()) return apiGet<FlowDetail[]>(`/api/v1/gl/cash-flow-details?layout=${layout}&from=${from}&to=${to}`);
      const { data, error } = await (supabase as any).rpc("cash_flow_details", { _layout: layout, _from: from, _to: to });
      if (error) throw error;
      return ((data ?? []) as FlowDetail[]).filter((d) => d.line_code === model?.controls.non_cash || d.line_code === model?.controls.unclassified);
    },
  });
  const currency = tenant?.currency ?? "—";
  const layoutName = model ? labelOf(model) : "";
  const period = isBalance ? `au ${dateFr(to)}` : `du ${dateFr(from)} au ${dateFr(to)}`;
  const title = tr("gl:statements.layoutname_period_comparatif_n_1", { layoutName: layoutName, period: period });
  const rows = lines.map((l) => ({ code: l.line_code, rubrique: l.label, montant: Number(l.amount), montant_n_1: l.amount_prior == null ? "—" : Number(l.amount_prior) }));
  const cols: { key: "code" | "rubrique" | "montant" | "montant_n_1"; header: string }[] = [
    { key: "code", header: tr("gl:statements.ref") }, { key: "rubrique", header: tr("gl:statements.rubrique") },
    { key: "montant", header: tr("gl:statements.montant_currency", { currency: currency }) }, { key: "montant_n_1", header: `N-1 (${currency})` },
  ];

  return (
    <section aria-label={tr("gl:statements.etats_financiers_syscohada")} className="space-y-3">
      <div className="flex flex-wrap items-end gap-3 bg-card border border-border rounded-lg p-3">
        <div className="space-y-1 min-w-0 max-w-full"><Label className="text-xs" htmlFor="fs-layout">{tr("gl:statements.etat")}</Label>
          <select id="fs-layout" className="h-8 w-full max-w-full rounded-md border border-input bg-background px-2 text-xs" value={layout} onChange={(e) => setLayout(e.target.value)}>
            {layouts.map((l) => <option key={l.code} value={l.code}>{labelOf(l)}</option>)}
          </select></div>
        {!isBalance && <div className="space-y-1"><Label className="text-xs" htmlFor="fs-from">{tr("gl:statements.du")}</Label>
          <Input id="fs-from" type="date" className="h-8 text-xs w-40" value={from} onChange={(e) => { setDefaultPeriodSet(true); setFrom(e.target.value); }} /></div>}
        <div className="space-y-1"><Label className="text-xs" htmlFor="fs-to">{tr("gl:statements.au")}</Label>
          <Input id="fs-to" type="date" className="h-8 text-xs w-40" value={to} onChange={(e) => setTo(e.target.value)} /></div>
        <div className="ml-auto flex flex-wrap gap-2">
          <ExportMenu size="sm" variant="outline" className="h-8 text-xs" data-testid="btn-export-statement" disabled={rows.length === 0}
            onPick={(f) => exportTable(f, rows, cols, fileName, title)}>{tr("gl:statements.exporter")}</ExportMenu>
          <DocumentPrintButtons disabled={rows.length === 0} excel={false} testId="financial-statement-print"
            build={() => ({
              // État financier : pièce à en-tête de la société, pas une simple liste.
              title: layoutName, fileName: `${fileName}-${to}`, subtitle: tr("gl:statements.periode_period_montants_en_currency", { period: period, currency: currency }), currency,
              amountInWords: false, orientation: "portrait",
              header: [[tr("gl:statements.etat"), layoutName], [tr("gl:statements.periode"), isBalance ? tr("gl:statements.arrete_au_v0", { v0: dateFr(to) }) : tr("gl:statements.du_v0_au_v1", { v0: dateFr(from), v1: dateFr(to) })],
                [tr("gl:statements.comparatif"), isBalance ? tr("gl:statements.au_v0", { v0: dateFr(priorTo) }) : tr("gl:statements.du_v0_au_v1", { v0: dateFr(priorFrom!), v1: dateFr(priorTo) })], [tr("gl:statements.devise"), currency]],
              columns: [{ label: tr("gl:statements.ref") }, { label: tr("gl:statements.rubrique") }, { label: tr("gl:statements.exercice_n"), align: "right" }, { label: tr("gl:statements.exercice_n_1"), align: "right" }],
              rows: lines.map((l) => [l.line_code, l.label, fmtAmount(Number(l.amount)), l.amount_prior == null ? "—" : fmtAmount(Number(l.amount_prior))]),
              footer: [],
              notes: settings?.report_note ?? undefined,
              signatures: printSignatures(settings, "report"),
            })} />
        </div>
      </div>
      {isCashFlow && <p className="text-[11px] text-muted-foreground" data-testid="cash-flow-method">{tr("gl:statements.tableau_calcule_sur_le_grand_livre_la")}</p>}
      {drill && <StatementDrilldown layout={layout} cashflow={isCashFlow} layoutName={layoutName} line={drill} from={isBalance ? null : from} ledgerFrom={from}
        to={to} currency={currency} onClose={() => setDrill(null)} />}
      <p className="text-[11px] text-muted-foreground">{tr("gl:statements.cliquez_sur_la_reference_dune_rubrique_pour")}</p>
      {(error || layoutsQuery.error) && <p className="text-xs text-destructive" role="alert">{((error ?? layoutsQuery.error) as Error).message}</p>}
      {isLoading || layoutsQuery.isLoading ? <div className="flex justify-center py-10"><Loader2 className="w-5 h-5 animate-spin text-muted-foreground" /></div> : (
        <div className="card-elevated min-w-0">
          <Table mobileColumns={[{ label: tr("gl:statements.ref") }, { label: tr("gl:statements.rubrique"), kind: "primary" }, { label: currency }, { label: tr("gl:statements.n_1") }]} aria-label={layoutName} className="w-full text-xs" data-testid="financial-statement">
            <TableHeader><TableRow className="bg-muted/30 text-muted-foreground"><TableHead className="text-left p-2 w-16">{tr("gl:statements.ref")}</TableHead><TableHead className="text-left">{tr("gl:statements.rubrique")}</TableHead><TableHead className="text-right pr-3">{tr("gl:statements.montant")}{currency})</TableHead><TableHead className="text-right pr-3">{tr("gl:statements.n_1")}{currency})</TableHead></TableRow></TableHeader>
            <TableBody>
              {lines.map((l) => (
                <TableRow key={l.line_code} data-testid="statement-line" className={cn("border-t border-border/50", (l.kind === "total" || l.kind === "cash_open") && "bg-muted/20 font-semibold",
                  isCashFlow && controls.includes(l.line_code) && "text-muted-foreground italic")}>
                  <TableCell className="p-2 font-mono">
                    {/* Forage (V367) : rubrique → comptes → écritures → pièce. */}
                    <Button variant="link" className="h-auto p-0 font-mono text-xs" title={tr("gl:statements.detail_de_la_rubrique_line_code", { line_code: l.line_code })}
                      onClick={() => setDrill({ line_code: l.line_code, label: l.label, amount: Number(l.amount) })}>{l.line_code}</Button>
                  </TableCell><TableCell>{l.label}</TableCell>
                  <TableCell className={cn("text-right pr-3 tabular-nums", Number(l.amount) < 0 && "text-destructive")}>{fmt(l.amount)} {currency}</TableCell>
                  <TableCell className={cn("text-right pr-3 tabular-nums", l.amount_prior != null && Number(l.amount_prior) < 0 && "text-destructive")}>{l.amount_prior == null ? "—" : `${fmt(l.amount_prior)} ${currency}`}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {isCashFlow && !isLoading && lines.length > 0 && (controlsOff ? (
        <div className="card-elevated p-3 space-y-2" data-testid="cash-flow-controls" role="alert">
          <p className="text-xs font-medium text-destructive">{tr("gl:statements.le_tableau_nest_pas_equilibre_mouvements_a")}</p>
          <Table mobileColumns={[{ label: tr("gl:statements.controle") }, { label: tr("gl:statements.compte"), kind: "primary" }, { label: tr("gl:statements.sens") }, { label: tr("gl:statements.montant_2") }]} aria-label={tr("gl:statements.controle")} className="w-full text-xs">
            <TableHeader><TableRow className="text-muted-foreground"><TableHead className="text-left">{tr("gl:statements.controle")}</TableHead><TableHead className="text-left">{tr("gl:statements.compte")}</TableHead><TableHead className="text-left">{tr("gl:statements.sens")}</TableHead><TableHead className="text-right">{tr("gl:statements.montant_2")}</TableHead></TableRow></TableHeader>
            <TableBody>{(flowDetails ?? []).map((d) => (
              <TableRow key={`${d.line_code}-${d.account_code}-${d.side}`} className="border-t border-border/50">
                <TableCell className="py-1">{d.line_code === model?.controls.unclassified ? tr("gl:statements.non_classe") : tr("gl:statements.sans_effet_de_tresorerie")}</TableCell>
                <TableCell>{d.account_code} — {d.account_name}</TableCell><TableCell>{d.side === "debit" ? tr("gl:statements.debit") : tr("gl:statements.credit")}</TableCell>
                <TableCell className="text-right tabular-nums">{fmt(d.amount)} {currency}</TableCell>
              </TableRow>))}</TableBody>
          </Table>
          <p className="text-[11px] text-muted-foreground">{tr("gl:statements.une_operation_sans_effet_de_tresorerie_nest")}</p>
        </div>
      ) : <p className="text-[11px] text-success" data-testid="cash-flow-balanced">{tr("gl:statements.controles_nuls_la_variation_des_flux_explique")}</p>)}
    </section>
  );
}
