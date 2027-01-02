import { PageHeader } from "@/components/PageHeader";
import { useId, useMemo, useState } from "react";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { ExportButtons } from "@/components/ExportButtons";
import { PayrollDeclarations } from "@/components/PayrollDeclarations";
import { PayrollBook } from "@/components/PayrollBook";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableHeader, TableBody, TableHead, TableRow, TableCell } from "@/components/ui/table";
import { FileText, Lock, Printer, Wallet, CalendarDays, CalendarRange, Building2 } from "lucide-react";
import { ComposedChart, Bar, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend } from "recharts";
import { HrKpiCard, TrendBadge, compactAmount, monthLabel } from "@/components/HrKpi";
import { percentChange } from "@/lib/payroll-trends";
import { usePayrollRegister, usePayrollRuns, useTenantFiscalYearStart, useMyHrRoles, type PayrollRegisterRow } from "@/hooks/use-hr-data";
import { canDo, actionTooltip, maskAmount } from "@/lib/hr-roles";
import { exportToPDF } from "@/lib/pdf-export";
import { validatePayrollReportRange } from "@/lib/hr-periods";
import { fiscalYearStartPeriod, postedPayrollToDateTotals, sumReportAmounts } from "@/lib/payroll-summary";

import { tr } from "@/i18n";
import { localIsoDate, formatDateTime, formatNumber } from "@/lib/locale-format";
import { useTranslation } from "react-i18next";
const fmt = (n: number) => formatNumber(Math.round(n));
const EMPTY_REGISTER_ROWS: PayrollRegisterRow[] = [];

export default function HrReporting() {
  // Charge le catalogue RH (suspend jusqu'au chargement) et rerend la page au changement de langue.
  useTranslation("hr");
  const designFieldId = useId();
  const perms = useMyHrRoles();
  const canExport = canDo(perms, "export");
  const canViewAmounts = canDo(perms, "view_sensitive");
  const exportTip = actionTooltip(perms, "export", tr("hr:hr_reporting.exporter"));

  const { data: runs = [], isLoading: lr, isError: runsError, error: runsErrorInfo, refetch: refetchRuns } = usePayrollRuns();
  const fiscalStart = useTenantFiscalYearStart();

  const currentPeriod = localIsoDate().slice(0, 7);
  const defaultFrom = fiscalYearStartPeriod(currentPeriod, fiscalStart.data ?? 1);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const reportFrom = from || defaultFrom;
  const reportTo = to || currentPeriod;
  const rangeError = validatePayrollReportRange(reportFrom, reportTo);
  const register = usePayrollRegister(reportFrom, reportTo, canViewAmounts && !rangeError);
  const hasDataError = runsError || register.isError || fiscalStart.isError;
  const registerRows = register.data ?? EMPTY_REGISTER_ROWS;

  const filteredRuns = useMemo(
    () => runs.filter((r) => r.status === "posted" && r.period >= reportFrom && r.period <= reportTo),
    [runs, reportFrom, reportTo],
  );
  // HRP-UI-04 : le registre ne compte que les cycles comptabilisés ; quand il est vide, on dit pourquoi
  // (cycles de la période encore en préparation, ou dernier mois comptabilisé hors de la période choisie).
  const notPostedInRange = runs.filter((r) => r.status !== "posted" && r.status !== "reversed" && r.period >= reportFrom && r.period <= reportTo).length;
  const lastPosted = runs.filter((r) => r.status === "posted").map((r) => r.period).sort().at(-1) ?? null;

  const monthly = useMemo(() => {
    const map = new Map<string, { period: string; label: string; currency: string | null; gross: number; deductions: number; taxes: number; employerCharges: number; net: number; runs: number }>();
    filteredRuns.forEach((r) => {
      const currency = r.payroll_currency_code?.trim().toUpperCase() || null;
      const key = `${r.period}|${currency ?? "?"}`;
      const cur = map.get(key) || { period: r.period, label: `${r.period} · ${currency ?? "?"}`, currency, gross: 0, deductions: 0, taxes: 0, employerCharges: 0, net: 0, runs: 0 };
      cur.gross += Number(r.gross_total || 0);
      cur.deductions += Number(r.deductions_total || 0);
      cur.taxes += Number(r.taxes_total || 0);
      cur.employerCharges += Number(r.employer_charges_total || 0);
      cur.net += Number(r.net_total || 0);
      cur.runs += 1;
      map.set(key, cur);
    });
    const rows = Array.from(map.values()).sort((a, b) => a.period.localeCompare(b.period) || (a.currency ?? "").localeCompare(b.currency ?? ""));
    // Variation du net contre le mois précédent de la même devise (jamais entre deux devises).
    const lastNet = new Map<string, number>();
    return rows.map((row) => {
      const key = row.currency ?? "?";
      const change = percentChange(row.net, lastNet.get(key));
      lastNet.set(key, row.net);
      return { ...row, employerCost: row.gross + row.employerCharges, netChange: change, chartLabel: monthLabel(row.period) };
    });
  }, [filteredRuns]);

  const byDept = useMemo(() => {
    const currencyByPeriod = new Map(filteredRuns.map((run) => [run.period, run.payroll_currency_code?.trim().toUpperCase() || null]));
    const m = new Map<string, { dept: string; currency: string | null; employees: Set<string>; gross: number }>();
    registerRows.forEach((row, index) => {
      const dept = row.department === null ? tr("hr:hr_reporting.affectation_historique_inconnue") : row.department.trim() || tr("hr:hr_reporting.non_assigne_au_calcul");
      const currency = row.period ? currencyByPeriod.get(row.period) ?? null : null;
      const key = `${dept}|${currency ?? "?"}`;
      const cur = m.get(key) || { dept, currency, employees: new Set<string>(), gross: 0 };
      cur.employees.add(row.matricule || `ligne-${index}`);
      cur.gross += Number(row.gross || 0);
      m.set(key, cur);
    });
    return Array.from(m.values()).map((row) => ({ ...row, count: row.employees.size }))
      .sort((a, b) => b.gross - a.gross);
  }, [filteredRuns, registerRows]);

  const totalGross = sumReportAmounts(monthly.map((row) => ({ currency: row.currency, amount: row.gross })));
  const totalNet = sumReportAmounts(monthly.map((row) => ({ currency: row.currency, amount: row.net })));
  const totalEmployerCost = sumReportAmounts(monthly.map((row) => ({ currency: row.currency, amount: row.employerCost })));
  const totalEmployerCharges = sumReportAmounts(monthly.map((row) => ({ currency: row.currency, amount: row.employerCharges })));
  const lastMonthRow = monthly.filter((row) => row.period === reportTo).at(-1);
  const amount = (v: number | null) => v === null ? tr("hr:hr_reporting.non_comparable") : maskAmount(perms, v);
  const toDateTotals = postedPayrollToDateTotals(runs, reportTo, fiscalStart.data ?? 1);
  const { fiscalStartPeriod, mtdGross, mtdNet, ytdGross, ytdNet } = {
    fiscalStartPeriod: toDateTotals.yearStart, ...toDateTotals,
  };
  const currencies = [...new Set(monthly.map((row) => row.currency))];
  const reportCurrency = currencies.length === 1 ? currencies[0] : currencies.length > 1 ? tr("hr:hr_reporting.devises_mixtes") : "—";
  const chartComparable = currencies.length <= 1 && monthly.every((row) => !!row.currency);
  const monthlyExportRows = monthly.map((row) => ({
    period: row.period,
    currency: row.currency ?? tr("hr:hr_reporting.devise_non_enregistree"),
    runs: row.runs,
    gross: canViewAmounts ? row.gross : tr("hr:hr_reporting.masque"),
    deductions: canViewAmounts ? row.deductions : tr("hr:hr_reporting.masque"),
    taxes: canViewAmounts ? row.taxes : tr("hr:hr_reporting.masque"),
    employerCharges: canViewAmounts ? row.employerCharges : tr("hr:hr_reporting.masque"),
    net: canViewAmounts ? row.net : tr("hr:hr_reporting.masque"),
  }));
  const monthlyExportColumns = [
    { key: "period", header: tr("hr:hr_reporting.periode"), width: 14 },
    { key: "currency", header: tr("hr:hr_reporting.devise"), width: 16 },
    { key: "runs", header: tr("hr:hr_reporting.cycles_comptabilises"), width: 22 },
    { key: "gross", header: tr("hr:hr_reporting.brut"), width: 18 },
    { key: "deductions", header: tr("hr:hr_reporting.retenues_salariales"), width: 22 },
    { key: "taxes", header: tr("hr:hr_reporting.impots"), width: 18 },
    { key: "employerCharges", header: tr("hr:hr_reporting.charges_employeur"), width: 22 },
    { key: "net", header: tr("hr:hr_reporting.net"), width: 18 },
  ] as const;
  const departmentExportRows = byDept.map((row) => ({
    department: row.dept,
    currency: row.currency ?? tr("hr:hr_reporting.devise_non_enregistree"),
    employees: row.count,
    gross: row.gross,
  }));
  const departmentExportColumns = [
    { key: "department", header: tr("hr:hr_reporting.departement"), width: 28 },
    { key: "currency", header: tr("hr:hr_reporting.devise"), width: 16 },
    { key: "employees", header: tr("hr:hr_reporting.effectif_distinct"), width: 20 },
    { key: "gross", header: tr("hr:hr_reporting.brut_comptabilise"), width: 22 },
  ] as const;

  const onExportPdf = () => {
    if (!canExport || rangeError || monthly.length === 0) return;
    exportToPDF<{ period: string; label: string; currency: string | null; runs: number; gross: number; deductions: number; taxes: number; employerCharges: number; net: number }>({
      filename: `hr-register-${reportFrom}-to-${reportTo}`,
      title: tr("hr:hr_reporting.registre_paie_reportfrom_reportto", { reportFrom: reportFrom, reportTo: reportTo }),
      subtitle: tr("hr:hr_reporting.length_periode_s_length2_cycle_s", { length: monthly.length, length2: filteredRuns.length }),
      columns: [
        { key: "period", header: tr("hr:hr_reporting.periode"), format: (r) => r.period },
        { key: "currency", header: tr("hr:hr_reporting.devise"), format: (r) => r.currency ?? tr("hr:hr_reporting.devise_non_enregistree") },
        { key: "runs", header: tr("hr:hr_reporting.cycles"), format: (r) => String(r.runs) },
        { key: "gross", header: tr("hr:hr_reporting.brut"), format: (r) => maskAmount(perms, r.gross) },
        { key: "deductions", header: tr("hr:hr_reporting.retenues_salariales"), format: (r) => maskAmount(perms, r.deductions) },
        { key: "taxes", header: tr("hr:hr_reporting.impots"), format: (r) => maskAmount(perms, r.taxes) },
        { key: "employerCharges", header: tr("hr:hr_reporting.charges_employeur"), format: (r) => maskAmount(perms, r.employerCharges) },
        { key: "net", header: tr("hr:hr_reporting.net"), format: (r) => maskAmount(perms, r.net) },
      ],
      rows: monthly,
    });
  };

  const onExportDepartmentPdf = () => {
    if (!canExport || !canViewAmounts || rangeError || departmentExportRows.length === 0) return;
    void exportToPDF({
      filename: `hr-departments-${reportFrom}-to-${reportTo}`,
      title: tr("hr:hr_reporting.paie_comptabilisee_par_departement"),
      subtitle: tr("hr:hr_reporting.periode_reportfrom_a_reportto_montants_r", { reportFrom: reportFrom, reportTo: reportTo }),
      columns: [
        { key: "department", header: tr("hr:hr_reporting.departement") },
        { key: "currency", header: tr("hr:hr_reporting.devise") },
        { key: "employees", header: tr("hr:hr_reporting.effectif_distinct") },
        { key: "gross", header: tr("hr:hr_reporting.brut_comptabilise"), format: (row) => fmt(Number(row.gross)) },
      ],
      rows: departmentExportRows,
    });
  };

  const printReport = () => {
    if (!canExport || rangeError || monthly.length === 0) return;
    document.body.classList.add("printing-payroll-report");
    window.onafterprint = () => {
      document.body.classList.remove("printing-payroll-report");
      window.onafterprint = null;
    };
    window.print();
  };

  return (
    <PageShell>
      <style>{`@page {
        size: A4 landscape; margin: 12mm;
        @bottom-right { content: "Page " counter(page) " / " counter(pages); font-size: 8pt; color: #555; }
      }
      @media print {
        body.printing-payroll-report * { visibility: hidden !important; }
        body.printing-payroll-report #payroll-print-report,
        body.printing-payroll-report #payroll-print-report * { visibility: visible !important; }
        body.printing-payroll-report #payroll-print-report { display: block !important; position: absolute; top: 0; left: 0; width: 100%; padding: 0; background: white; color: black; }
        body.printing-payroll-report #payroll-print-report table { width: 100%; border-collapse: collapse; margin: 12px 0 24px; }
        body.printing-payroll-report #payroll-print-report thead { display: table-header-group; }
        body.printing-payroll-report #payroll-print-report tr { break-inside: avoid; }
        body.printing-payroll-report #payroll-print-report th,
        body.printing-payroll-report #payroll-print-report td { border: 1px solid #777; padding: 5px 7px; font-size: 10pt; text-align: left; }
        body.printing-payroll-report #payroll-print-report h1 { font-size: 18pt; }
      }`}</style>
      <section id="payroll-print-report" className="hidden">
        <h1>{tr("hr:hr_reporting.registre_de_paie")}</h1>
        <p>{tr("hr:hr_reporting.periode_2")}{" "}{reportFrom}{" "}{tr("hr:hr_reporting.a")}{" "}{reportTo}{" "}{tr("hr:hr_reporting.genere_le")}{" "}{formatDateTime(new Date())}</p>
        <h2>{tr("hr:hr_reporting.cycles_comptabilises_par_periode_et_devi")}</h2>
        <table><thead><tr><th>{tr("hr:hr_reporting.periode")}</th><th>{tr("hr:hr_reporting.devise")}</th><th>{tr("hr:hr_reporting.cycles")}</th><th>{tr("hr:hr_reporting.brut")}</th><th>{tr("hr:hr_reporting.retenues")}</th><th>{tr("hr:hr_reporting.impots")}</th><th>{tr("hr:hr_reporting.charges_employeur")}</th><th>{tr("hr:hr_reporting.net")}</th></tr></thead>
          <tbody>{monthly.map((row) => <tr key={row.label}><td>{row.period}</td><td>{row.currency ?? tr("hr:hr_reporting.non_enregistree")}</td><td>{row.runs}</td><td>{maskAmount(perms, row.gross)}</td><td>{maskAmount(perms, row.deductions)}</td><td>{maskAmount(perms, row.taxes)}</td><td>{maskAmount(perms, row.employerCharges)}</td><td>{maskAmount(perms, row.net)}</td></tr>)}</tbody>
        </table>
        <h2>{tr("hr:hr_reporting.brut_comptabilise_par_departement")}</h2>
        <table><thead><tr><th>{tr("hr:hr_reporting.departement")}</th><th>{tr("hr:hr_reporting.devise")}</th><th>{tr("hr:hr_reporting.effectif_distinct")}</th><th>{tr("hr:hr_reporting.brut_comptabilise")}</th></tr></thead>
          <tbody>{byDept.map((row) => <tr key={`${row.dept}-${row.currency}`}><td>{row.dept}</td><td>{row.currency ?? tr("hr:hr_reporting.non_enregistree")}</td><td>{row.count}</td><td>{maskAmount(perms, row.gross)}</td></tr>)}</tbody>
        </table>
      </section>
      <div className="space-y-3 print:hidden">
        <Breadcrumb items={[{ label: tr("hr:hr_reporting.rh_paie"), href: "/hr" }, { label: tr("hr:hr_reporting.rapports") }]} />
        <GuidanceBanner
          title={tr("hr:hr_reporting.reporting_paie")}
          description={tr("hr:hr_reporting.cycles_comptabilises_et_lignes_reelles_p")}
        />
      <PageHeader title={tr("hr:hr_reporting.rh_paie_rapports")} />

        <Card>
          <CardContent className="py-2 flex flex-wrap items-end gap-2">
            <div>
              <label htmlFor={`${designFieldId}-0`} className="text-[10px] text-muted-foreground uppercase">{tr("hr:hr_reporting.de")}</label>
              <Input id={`${designFieldId}-0`} type="month" value={reportFrom} onChange={(e) => setFrom(e.target.value)} className="h-7 text-xs w-36 max-w-full" />
            </div>
            <div>
              <label htmlFor={`${designFieldId}-1`} className="text-[10px] text-muted-foreground uppercase">{tr("hr:hr_reporting.a_2")}</label>
              <Input id={`${designFieldId}-1`} type="month" value={reportTo} onChange={(e) => setTo(e.target.value)} className="h-7 text-xs w-36 max-w-full" />
            </div>
            <div className="ml-auto flex flex-wrap gap-2">
              <ExportButtons pdf={false} label={tr("hr:hr_reporting.registre")} rows={monthlyExportRows} columns={[...monthlyExportColumns]} filename={`hr-register-${reportFrom}-to-${reportTo}`} sheetName={tr("hr:hr_reporting.register_sheet")} disabled={!canExport || !!rangeError || hasDataError || lr || register.isLoading} />
              <Button size="sm" variant="outline" className="h-8 text-xs gap-1" disabled={!canExport || !!rangeError || hasDataError || monthly.length === 0 || lr} title={exportTip} onClick={onExportPdf}>
                {canExport ? <FileText className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}{" "}{tr("hr:hr_reporting.registre_pdf")}
              </Button>
              <Button size="sm" variant="outline" className="h-8 text-xs gap-1" disabled={!canExport || !!rangeError || hasDataError || monthly.length === 0 || lr} title={exportTip} onClick={printReport}>
                {canExport ? <Printer className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}{" "}{tr("hr:hr_reporting.imprimer")}
              </Button>
            </div>
          </CardContent>
        </Card>
        {rangeError && <p role="alert" className="text-xs text-destructive">{rangeError}</p>}
        {(runsError || register.isError || fiscalStart.isError) && (
          <div role="alert" className="flex items-center justify-between gap-3 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-xs flex-wrap">
            <span className="text-destructive">{tr("hr:hr_reporting.le_rapport_n_a_pas_pu")}{runsErrorInfo instanceof Error ? ` : ${runsErrorInfo.message}` : "."}</span>
            <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => { void refetchRuns(); void register.refetch(); void fiscalStart.refetch(); }}>{tr("hr:hr_reporting.reessayer")}</Button>
          </div>
        )}

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4">
          <HrKpiCard testId="hr-report-kpi-periode" icon={CalendarRange} label={tr("hr:hr_reporting.kpi_periode", { from: reportFrom, to: reportTo, currency: reportCurrency })}
            value={`${tr("hr:hr_reporting.brut")} ${amount(totalGross)}`}
            hint={`${tr("hr:hr_reporting.net")} ${amount(totalNet)} · ${tr("hr:hr_reporting.kpi_cycles_periodes", { cycles: fmt(filteredRuns.length), periodes: fmt(monthly.length) })}`} />
          <HrKpiCard testId="hr-report-kpi-mois" icon={CalendarDays} label={tr("hr:hr_reporting.kpi_mois", { month: monthLabel(reportTo) })}
            value={`${tr("hr:hr_reporting.brut")} ${amount(mtdGross)}`}
            hint={<span className="inline-flex flex-wrap items-center gap-1">{`${tr("hr:hr_reporting.net")} ${amount(mtdNet)}`}{canViewAmounts && lastMonthRow && <TrendBadge change={lastMonthRow.netChange} />}</span>} />
          <HrKpiCard testId="hr-report-kpi-exercice" icon={Wallet} label={tr("hr:hr_reporting.kpi_exercice", { from: fiscalStartPeriod, to: reportTo })}
            value={`${tr("hr:hr_reporting.brut")} ${amount(ytdGross)}`} hint={`${tr("hr:hr_reporting.net")} ${amount(ytdNet)}`} />
          <HrKpiCard testId="hr-report-kpi-cout" icon={Building2} label={tr("hr:hr_reporting.kpi_cout_employeur")}
            value={amount(totalEmployerCost)} hint={tr("hr:hr_reporting.kpi_dont_charges", { v: amount(totalEmployerCharges) })} />
        </div>

        <Card>
          <CardHeader className="py-2"><CardTitle className="text-xs">{tr("hr:hr_reporting.evolution_mensuelle")}</CardTitle></CardHeader>
          <CardContent className="h-64">
            {lr || register.isLoading ? <Skeleton className="h-full w-full" /> : !canViewAmounts ? (
              <p className="h-full flex items-center justify-center text-xs text-muted-foreground">{tr("hr:hr_reporting.les_montants_sont_masques_pour_votre")}</p>
            ) : monthly.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center gap-1 px-4 text-center text-xs text-muted-foreground" data-testid="hr-report-empty">
                <p>{tr("hr:hr_reporting.aucun_cycle_comptabilise_sur_la_periode")}</p>
                {notPostedInRange > 0 && <p>{tr("hr:hr_reporting.cycles_non_comptabilises", { count: notPostedInRange })}</p>}
                {lastPosted && <p>{tr("hr:hr_reporting.dernier_mois_comptabilise", { period: lastPosted })}</p>}
              </div>
            ) : !chartComparable ? (
              <p className="h-full flex items-center justify-center text-xs text-muted-foreground">{tr("hr:hr_reporting.devises_mixtes_ou_historiques_inconnus_u")}</p>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={monthly} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="chartLabel" tick={{ fontSize: 10 }} />
                  <YAxis tick={{ fontSize: 10 }} tickFormatter={compactAmount} width={48} />
                  <Tooltip formatter={(v: number) => fmt(v)} />
                  <Legend wrapperStyle={{ fontSize: 10 }} />
                  <Bar isAnimationActive={false} dataKey="gross" name={tr("hr:hr_reporting.brut")} fill="hsl(var(--chart-1))" radius={[3, 3, 0, 0]} maxBarSize={36} />
                  <Bar isAnimationActive={false} dataKey="net" name={tr("hr:hr_reporting.net")} fill="hsl(var(--chart-4))" radius={[3, 3, 0, 0]} maxBarSize={36} />
                  <Line type="monotone" isAnimationActive={false} dataKey="employerCost" name={tr("hr:hr_reporting.cout_employeur")} stroke="hsl(var(--chart-2))" strokeWidth={2} dot={{ r: 3 }} />
                </ComposedChart>
              </ResponsiveContainer>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="py-2"><CardTitle className="text-xs">{tr("hr:hr_reporting.registre_par_periode_et_devise")}</CardTitle></CardHeader>
          <CardContent>
            <Table aria-label={tr("hr:hr_reporting.cycles_comptabilises_par_periode_et_devi")} mobileColumns={[{ label: tr("hr:hr_reporting.periode"), kind: "primary" }, { label: tr("hr:hr_reporting.devise") }, { label: tr("hr:hr_reporting.cycles") }, { label: tr("hr:hr_reporting.brut") }, { label: tr("hr:hr_reporting.net") }, { label: tr("hr:hr_reporting.charges_employeur") }, { label: tr("hr:hr_reporting.variation_net") }]}>
              <TableHeader><TableRow>
                <TableHead className="h-auto text-[11px]">{tr("hr:hr_reporting.periode")}</TableHead>
                <TableHead className="h-auto text-[11px]">{tr("hr:hr_reporting.devise")}</TableHead>
                <TableHead className="h-auto text-[11px] text-right">{tr("hr:hr_reporting.cycles")}</TableHead>
                <TableHead className="h-auto text-[11px] text-right">{tr("hr:hr_reporting.brut")}</TableHead>
                <TableHead className="h-auto text-[11px] text-right">{tr("hr:hr_reporting.net")}</TableHead>
                <TableHead className="h-auto text-[11px] text-right">{tr("hr:hr_reporting.charges_employeur")}</TableHead>
                <TableHead className="h-auto text-[11px] text-right">{tr("hr:hr_reporting.variation_net")}</TableHead>
              </TableRow></TableHeader>
              <TableBody>
                {monthly.map((row) => <TableRow key={row.label}>
                  <TableCell className="text-xs">{row.period}</TableCell>
                  <TableCell className="text-xs">{row.currency ?? tr("hr:hr_reporting.non_enregistree")}</TableCell>
                  <TableCell className="text-xs text-right">{row.runs}</TableCell>
                  <TableCell className="text-xs text-right font-mono">{maskAmount(perms, row.gross)}</TableCell>
                  <TableCell className="text-xs text-right font-mono">{maskAmount(perms, row.net)}</TableCell>
                  <TableCell className="text-xs text-right font-mono">{maskAmount(perms, row.employerCharges)}</TableCell>
                  <TableCell className="text-xs text-right">{canViewAmounts && row.netChange != null ? <TrendBadge change={row.netChange} /> : "—"}</TableCell>
                </TableRow>)}
                {monthly.length === 0 && <TableRow><TableCell colSpan={7} className="py-5 text-center text-xs text-muted-foreground">{tr("hr:hr_reporting.aucun_cycle_comptabilise")}</TableCell></TableRow>}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="py-2 flex flex-row flex-wrap items-center justify-between gap-2">
            <CardTitle className="text-xs">{tr("hr:hr_reporting.brut_comptabilise_par_departement_et_dev")}</CardTitle>
            <div className="flex gap-2 flex-wrap">
              <ExportButtons pdf={false} label={tr("hr:hr_reporting.departements")} rows={departmentExportRows} columns={[...departmentExportColumns]} filename={`hr-departments-${reportFrom}-to-${reportTo}`} sheetName={tr("hr:hr_reporting.departements")} disabled={!canExport || !canViewAmounts || !!rangeError || hasDataError || register.isLoading} />
              <Button size="sm" variant="outline" className="h-8 text-xs gap-1" disabled={!canExport || !canViewAmounts || !!rangeError || hasDataError || departmentExportRows.length === 0 || register.isLoading} title={exportTip} onClick={onExportDepartmentPdf}>
                {canExport ? <FileText className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />} PDF
              </Button>
            </div>
          </CardHeader>
          <CardContent>
            {register.isLoading ? <Skeleton className="h-32 w-full" /> : !canViewAmounts ? (
              <p className="py-5 text-center text-xs text-muted-foreground">{tr("hr:hr_reporting.le_droit_de_consultation_des_montants")}</p>
            ) : (
              <Table aria-label={tr("hr:hr_reporting.paie_par_departement")} mobileColumns={[{ label: tr("hr:hr_reporting.departement"), kind: "primary" }, { label: tr("hr:hr_reporting.devise") }, { label: tr("hr:hr_reporting.effectif_distinct") }, { label: tr("hr:hr_reporting.brut_comptabilise") }]}>
                <TableHeader><TableRow>
                  <TableHead className="h-auto text-[11px]">{tr("hr:hr_reporting.departement")}</TableHead>
                  <TableHead className="h-auto text-[11px]">{tr("hr:hr_reporting.devise")}</TableHead>
                  <TableHead className="h-auto text-[11px] text-right">{tr("hr:hr_reporting.effectif_distinct")}</TableHead>
                  <TableHead className="h-auto text-[11px] text-right">{tr("hr:hr_reporting.brut_comptabilise")}</TableHead>
                </TableRow></TableHeader>
                <TableBody>
                  {byDept.map((row) => <TableRow key={`${row.dept}-${row.currency}`}>
                    <TableCell className="text-xs">{row.dept}</TableCell>
                    <TableCell className="text-xs">{row.currency ?? tr("hr:hr_reporting.non_enregistree")}</TableCell>
                    <TableCell className="text-xs text-right">{row.count}</TableCell>
                    <TableCell className="text-xs text-right font-mono">{maskAmount(perms, row.gross)}</TableCell>
                  </TableRow>)}
                  {byDept.length === 0 && <TableRow><TableCell colSpan={4} className="py-5 text-center text-xs text-muted-foreground">{tr("hr:hr_reporting.aucune_ligne_comptabilisee")}</TableCell></TableRow>}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
        {/* Livre de paie : le détail par salarié et par rubrique des cycles comptabilisés de la période. */}
        {canViewAmounts && <PayrollBook runs={filteredRuns} canExport={canExport} />}
        {canViewAmounts && <PayrollDeclarations canExport={canExport} />}
      </div>
    </PageShell>
  );
}

