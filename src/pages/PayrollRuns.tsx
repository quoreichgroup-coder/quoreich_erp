import { GlTransferAction } from "@/components/GlTransferPanel";
import { Table, TableHeader, TableBody, TableHead, TableRow, TableCell } from "@/components/ui/table";
import { PageHeader } from "@/components/PageHeader";
import { useMemo, useState } from "react";
import { TransactionTabsBar } from "@/components/TransactionTabsBar";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import {
  Wallet, CalendarClock, Users, TrendingUp, Lock, Plus, ExternalLink, FileText,
  Search, ArrowUpDown, X,
} from "lucide-react";
import {
  usePayrollKpis, useMyHrRoles, useCreatePayrollRun, type PayrollRun,
} from "@/hooks/use-hr-data";
import { canDo, actionTooltip, maskAmount } from "@/lib/hr-roles";
import { ExportButtons } from "@/components/ExportButtons";
import { exportToPDF } from "@/lib/pdf-export";
import { PayrollRunDialog } from "@/components/PayrollRunDialog";
import { validatePayrollRunInput } from "@/lib/hr-periods";
import { dateFr } from "@/lib/document-pdf";

import { tr } from "@/i18n";
import { formatDate } from "@/lib/locale-format";
import { useTranslation } from "react-i18next";
const STATUS_STYLES: Record<string, string> = {
  draft:    "bg-muted text-muted-foreground border-muted",
  approved: "bg-primary/15 text-primary border-primary/20",
  posted:   "bg-success/15 text-success border-success/20",
  reversed: "bg-destructive/10 text-destructive border-destructive/20",
};
const STATUS_LABEL: Record<string, string> = {
  get draft() { return tr("hr:payroll_runs.brouillon"); }, get approved() { return tr("hr:payroll_runs.approuve"); }, get posted() { return tr("hr:payroll_runs.comptabilise"); }, get reversed() { return tr("hr:payroll_runs.contrepasse"); },
};

type SortKey = "period" | "pay_date" | "status" | "gross_total" | "net_total" | "employee_count";

// Flèches de tri : signes, pas du texte à traduire.
const SORT_ASC = "\u2191";
const SORT_DESC = "\u2193";

export default function PayrollRuns() {
  // Charge le catalogue RH (suspend jusqu'au chargement) et rerend la page au changement de langue.
  useTranslation("hr");
  const perms = useMyHrRoles();
  const canExport = canDo(perms, "export");
  const canCreate = canDo(perms, "create_payroll_run");
  const exportTip = actionTooltip(perms, "export", tr("hr:payroll_runs.exporter_les_cycles"));
  const createTip = actionTooltip(perms, "create_payroll_run", tr("hr:payroll_runs.creer_un_cycle"));
  const kpis = usePayrollKpis();
  const [openRun, setOpenRun] = useState<PayrollRun | null>(null);
  const [createOpen, setCreateOpen] = useState(false);

  // Filters / search / sort
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<string>("all");
  const [periodFilter, setPeriodFilter] = useState<string>(""); // AAAA or AAAA-MM
  const [sortKey, setSortKey] = useState<SortKey>("pay_date");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");

  const filtered = useMemo(() => {
    const term = q.trim().toLowerCase();
    let rows = kpis.runs.filter((r) => {
      if (status !== "all" && r.status !== status) return false;
      if (periodFilter && !r.period.startsWith(periodFilter)) return false;
      if (term && !(r.period.toLowerCase().includes(term) || r.pay_date.includes(term) || r.status.includes(term))) return false;
      return true;
    });
    rows = [...rows].sort((a, b) => {
      const va = a[sortKey] as string | number;
      const vb = b[sortKey] as string | number;
      const cmp = typeof va === "number" && typeof vb === "number"
        ? va - vb
        : String(va).localeCompare(String(vb));
      return sortDir === "asc" ? cmp : -cmp;
    });
    return rows;
  }, [kpis.runs, q, status, periodFilter, sortKey, sortDir]);

  const toggleSort = (k: SortKey) => {
    if (k === sortKey) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else { setSortKey(k); setSortDir("desc"); }
  };

  const resetFilters = () => { setQ(""); setStatus("all"); setPeriodFilter(""); };

  const exportRows = filtered.map((r) => ({
    period: r.period,
    pay_date: r.pay_date,
    currency: r.payroll_currency_code ?? tr("hr:payroll_runs.devise_non_enregistree"),
    status: STATUS_LABEL[r.status] ?? r.status,
    employees: r.employee_count,
    gross: canDo(perms, "view_sensitive") ? Number(r.gross_total) : tr("hr:payroll_runs.masque"),
    net: canDo(perms, "view_sensitive") ? Number(r.net_total) : tr("hr:payroll_runs.masque"),
  }));
  const exportColumns = [
    { key: "period", header: tr("hr:payroll_runs.periode"), width: 14 },
    { key: "pay_date", header: tr("hr:payroll_runs.date_de_paie"), width: 16 },
    { key: "currency", header: tr("hr:payroll_runs.devise"), width: 16 },
    { key: "status", header: tr("hr:payroll_runs.statut"), width: 18 },
    { key: "employees", header: tr("hr:payroll_runs.effectif"), width: 12 },
    { key: "gross", header: tr("hr:payroll_runs.brut"), width: 18 },
    { key: "net", header: tr("hr:payroll_runs.net"), width: 18 },
  ] as const;
  const handleExportPdf = () => {
    if (!canExport) return;
    void exportToPDF({
      filename: `cycles-paie-${new Date().toISOString().slice(0, 10)}`,
      title: tr("hr:payroll_runs.cycles_de_paie"),
      subtitle: tr("hr:payroll_runs.filtres_appliques_length_cycle_s_v", { length: filtered.length, v: formatDate(new Date().toISOString().slice(0, 10)) }),
      columns: exportColumns.map((column) => ({ key: column.key, header: column.header })),
      rows: exportRows,
    });
  };

  return (
    <PageShell>
      <Breadcrumb items={[{ label: tr("hr:payroll_runs.rh_et_paie"), href: "/hr" }, { label: tr("hr:payroll_runs.transactions") }, { label: tr("hr:payroll_runs.cycles_de_paie") }]} />
        <TransactionTabsBar module="/hr" />
      <GuidanceBanner
        title={tr("hr:payroll_runs.tableau_de_bord_paie")}
        description={tr("hr:payroll_runs.kpi_derniers_cycles_et_prochaines_echean")}
      />

      {kpis.isError && (
        <div role="alert" className="mb-4 flex items-center justify-between gap-3 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-xs flex-wrap">
          <span className="text-destructive">{tr("hr:payroll_runs.les_donnees_de_paie_ne_sont")}</span>
          <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => void kpis.refetch()}>{tr("hr:payroll_runs.reessayer")}</Button>
        </div>
      )}

      <div className="flex items-center justify-between mb-4 gap-2 flex-wrap">
        <PageHeader title={<span className="inline-flex flex-wrap items-center gap-2">
          <Wallet className="w-4 h-4 text-primary" />{" "}{tr("hr:payroll_runs.cycles_de_paie")}
        </span>} />
        <div className="flex items-center gap-2 flex-wrap">
          <CreateRunButton open={createOpen} onOpenChange={setCreateOpen} disabled={!canCreate} tip={createTip} />
          <ExportButtons pdf={false} label={tr("hr:payroll_runs.cycles")} rows={exportRows} columns={[...exportColumns]} filename={`cycles-paie-${new Date().toISOString().slice(0, 10)}`} sheetName="Cycles de paie" disabled={!canExport || kpis.isError} />
          <Button variant="outline" size="sm" className="h-8 text-xs gap-1" disabled={!canExport || filtered.length === 0 || kpis.isError} aria-label={exportTip} title={exportTip} onClick={handleExportPdf}>
            {canExport ? <FileText className="w-3 h-3" /> : <Lock className="w-3 h-3" />} PDF
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-4 gap-3 mb-4">
        <Kpi label={tr("hr:payroll_runs.employes_actifs")} value={kpis.isError ? "—" : String(kpis.activeEmployees)} icon={Users} />
        <Kpi label={tr("hr:payroll_runs.cycles_enregistres")} value={kpis.isError ? "—" : String(kpis.runsCount)} icon={CalendarClock} />
        <Kpi label={tr("hr:payroll_runs.brut_exercice")} value={kpis.isError ? tr("hr:payroll_runs.indisponible") : kpis.ytdGross == null ? tr("hr:payroll_runs.non_comparable") : maskAmount(perms, kpis.ytdGross)} suffix={kpis.currency} icon={TrendingUp} />
        <Kpi
          label={tr("hr:payroll_runs.dernier_cycle")}
          value={kpis.isError ? "—" : kpis.lastRun ? kpis.lastRun.period : "—"}
          sub={kpis.isError ? tr("hr:payroll_runs.donnees_indisponibles") : kpis.lastRun ? tr("hr:payroll_runs.net_perms_v", { perms: maskAmount(perms, Number(kpis.lastRun.net_total)), v: kpis.lastRun.payroll_currency_code ?? tr("hr:payroll_runs.devise_non_enregistree") }) : ""}
          icon={Wallet}
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <Card className="border-border lg:col-span-2">
          <CardContent className="p-0">
            <div className="px-4 py-3 border-b border-border flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold mr-auto">{tr("hr:payroll_runs.cycles_recents")}</h2>
              <div className="relative">
                <Search className="absolute left-2 top-1/2 -translate-y-1/2 w-3 h-3 text-muted-foreground" />
                <Input aria-label={tr("hr:payroll_runs.rechercher_periode_date")}
                  value={q} onChange={(e) => setQ(e.target.value)}
                  placeholder={tr("hr:payroll_runs.rechercher_periode_date")}
                  className="h-8 text-xs pl-7 w-56 max-w-full"
                />
              </div>
              <Input aria-label={tr("hr:payroll_runs.annee_mois_aaaa_ou_aaaa_mm")}
                value={periodFilter} onChange={(e) => setPeriodFilter(e.target.value)}
                placeholder={tr("hr:payroll_runs.annee_mois_aaaa_ou_aaaa_mm")}
                className="h-8 text-xs w-44 max-w-full"
              />
              <Select value={status} onValueChange={setStatus}>
                <SelectTrigger aria-label={tr("hr:payroll_runs.filtrer_les_cycles_de_paie_par")} className="h-8 text-xs w-36 max-w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{tr("hr:payroll_runs.tous_statuts")}</SelectItem>
                  <SelectItem value="draft">{tr("hr:payroll_runs.brouillon")}</SelectItem>
                  <SelectItem value="approved">{tr("hr:payroll_runs.approuve")}</SelectItem>
                  <SelectItem value="posted">{tr("hr:payroll_runs.comptabilise")}</SelectItem>
                  <SelectItem value="reversed">{tr("hr:payroll_runs.contrepasse")}</SelectItem>
                </SelectContent>
              </Select>
              {(q || status !== "all" || periodFilter) && (
                <Button variant="ghost" size="sm" className="h-8 px-2 text-xs" onClick={resetFilters}>
                  <X className="w-3 h-3 mr-1" />{" "}{tr("hr:payroll_runs.reinitialiser")}
                </Button>
              )}
            </div>
            <div className="px-4 py-1.5 text-[11px] text-muted-foreground border-b border-border/50">
              {filtered.length} / {kpis.runs.length}{" "}{tr("hr:payroll_runs.cycle_s")}
            </div>
            <div className="overflow-auto">
              <Table aria-label={tr("hr:payroll_runs.cycles_de_paie")} mobileColumns={[{ label: tr("hr:payroll_runs.periode"), kind: "primary", sortable: true }, { label: tr("hr:payroll_runs.date_de_paie"), sortable: true }, { label: tr("hr:payroll_runs.employes"), sortable: true }, { label: tr("hr:payroll_runs.brut"), sortable: true }, { label: tr("hr:payroll_runs.net"), sortable: true }, { label: tr("hr:payroll_runs.statut"), sortable: true }, { label: tr("hr:payroll_runs.actions"), kind: "actions" }]} className="w-full text-xs md:min-w-[40rem]">
                <TableHeader>
                  <TableRow className="border-b border-border bg-muted/30">
                    <SortTh active={sortKey === "period"} dir={sortDir} onClick={() => toggleSort("period")}>{tr("hr:payroll_runs.periode")}</SortTh>
                    <SortTh active={sortKey === "pay_date"} dir={sortDir} onClick={() => toggleSort("pay_date")}>{tr("hr:payroll_runs.date_paie")}</SortTh>
                    <SortTh active={sortKey === "employee_count"} dir={sortDir} onClick={() => toggleSort("employee_count")}>{tr("hr:payroll_runs.employes")}</SortTh>
                    <SortTh active={sortKey === "gross_total"} dir={sortDir} onClick={() => toggleSort("gross_total")} className="text-right">{tr("hr:payroll_runs.brut")}</SortTh>
                    <SortTh active={sortKey === "net_total"} dir={sortDir} onClick={() => toggleSort("net_total")} className="text-right">{tr("hr:payroll_runs.net")}</SortTh>
                    <SortTh active={sortKey === "status"} dir={sortDir} onClick={() => toggleSort("status")}>{tr("hr:payroll_runs.statut")}</SortTh>
                    <Th></Th>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filtered.length === 0 && (
                    <TableRow><TableCell colSpan={7} className="px-3 py-6 text-center text-muted-foreground">
                      {kpis.runs.length === 0 ? tr("hr:payroll_runs.aucun_cycle_enregistre") : tr("hr:payroll_runs.aucun_cycle_ne_correspond_aux_filtres")}
                    </TableCell></TableRow>
                  )}
                  {filtered.map((r) => (
                    <TableRow key={r.id} className="border-b border-border/50 hover:bg-muted/20">
                      <TableCell className="px-3 py-2 font-mono text-primary">{r.period}{r.run_kind === "regularization" && <span className="ml-1 font-sans text-[10px] text-muted-foreground">{tr("hr:payroll_runs.regularisation")}</span>}</TableCell>
                      <TableCell className="px-3 py-2 font-mono text-[11px]">{dateFr(r.pay_date ?? "")}</TableCell>
                      <TableCell className="px-3 py-2">{r.employee_count}</TableCell>
                      <TableCell className="px-3 py-2 text-right font-mono">{maskAmount(perms, Number(r.gross_total))}</TableCell>
                      <TableCell className="px-3 py-2 text-right font-mono">{maskAmount(perms, Number(r.net_total))}</TableCell>
                      <TableCell className="px-3 py-2">
                        <Badge variant="outline" className={`text-[10px] ${STATUS_STYLES[r.status] ?? STATUS_STYLES.draft}`}>
                          {STATUS_LABEL[r.status] ?? r.status}
                        </Badge>
                      </TableCell>
                      <TableCell className="px-3 py-2 text-right">
                        <Button size="sm" variant="ghost" className="h-7 text-[11px] gap-1" onClick={() => setOpenRun(r)}>
                          <ExternalLink className="w-3 h-3" />{" "}{tr("hr:payroll_runs.ouvrir")}
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>

        <Card className="border-border">
          <CardContent className="p-0">
            <div className="px-4 py-3 border-b border-border">
              <h2 className="text-sm font-semibold flex items-center gap-2">
                <CalendarClock className="w-3.5 h-3.5 text-primary" />{" "}{tr("hr:payroll_runs.prochaines_echeances")}
              </h2>
            </div>
            <div className="p-3 space-y-2">
              {kpis.upcoming.length === 0 && (
                <p className="text-xs text-muted-foreground text-center py-6">{tr("hr:payroll_runs.aucune_echeance_a_venir")}</p>
              )}
              {kpis.upcoming.map((r) => (
                <div key={r.id} className="flex items-center justify-between border border-border rounded-md px-3 py-2">
                  <div>
                    <div className="text-xs font-medium">{r.period}{r.run_kind === "regularization" ? tr("hr:payroll_runs.regularisation_2") : ""}</div>
                    <div className="text-[11px] text-muted-foreground font-mono">{dateFr(r.pay_date ?? "")}</div>
                  </div>
                  <Badge variant="outline" className={`text-[10px] ${STATUS_STYLES[r.status] ?? STATUS_STYLES.draft}`}>
                    {STATUS_LABEL[r.status] ?? r.status}
                  </Badge>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="mt-4"><GlTransferAction module="PAYROLL" /></div>
      <PayrollRunDialog run={openRun} open={!!openRun} onOpenChange={(v) => !v && setOpenRun(null)} />
    </PageShell>
  );
}

function CreateRunButton({
  open, onOpenChange, disabled, tip,
}: { open: boolean; onOpenChange: (v: boolean) => void; disabled: boolean; tip: string }) {
  const create = useCreatePayrollRun();
  const today = new Date();
  const defaultPeriod = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}`;
  const [period, setPeriod] = useState(defaultPeriod);
  const [payDate, setPayDate] = useState(today.toISOString().slice(0, 10));
  const inputError = validatePayrollRunInput(period, payDate);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button size="sm" className="h-8 text-xs gap-1" disabled={disabled} title={tip}>
          {disabled ? <Lock className="w-3 h-3" /> : <Plus className="w-3 h-3" />}{" "}{tr("hr:payroll_runs.nouveau_cycle")}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle className="text-sm">{tr("hr:payroll_runs.nouveau_cycle_de_paie")}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3 text-xs">
          <div>
            <label htmlFor="payroll-run-period" className="text-[11px] text-muted-foreground">{tr("hr:payroll_runs.periode_aaaa_mm")}</label>
            <Input id="payroll-run-period" type="month" value={period} onChange={(e) => setPeriod(e.target.value)} />
          </div>
          <div>
            <label htmlFor="payroll-run-pay-date" className="text-[11px] text-muted-foreground">{tr("hr:payroll_runs.date_de_paie")}</label>
            <Input id="payroll-run-pay-date" type="date" value={payDate} onChange={(e) => setPayDate(e.target.value)} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)} disabled={create.isPending}>{tr("hr:payroll_runs.annuler")}</Button>
          <Button
            size="sm" disabled={create.isPending || !!inputError}
            onClick={async () => {
              try {
                await create.mutateAsync({ period, pay_date: payDate });
                onOpenChange(false);
              } catch { /* toast handled in hook */ }
            }}
          >
            {create.isPending ? tr("hr:payroll_runs.creation") : tr("hr:payroll_runs.creer")}
          </Button>
        </DialogFooter>
        {inputError && <p role="alert" className="text-xs text-destructive">{inputError}</p>}
      </DialogContent>
    </Dialog>
  );
}

function Kpi({
  label, value, sub, suffix, icon: Icon,
}: { label: string; value: string; sub?: string; suffix?: string; icon: React.ElementType }) {
  return (
    <Card className="border-border">
      <CardContent className="p-3">
        <div className="flex items-center justify-between mb-1">
          <span className="text-[10px] uppercase tracking-wider text-muted-foreground">{label}</span>
          <Icon className="w-3.5 h-3.5 text-muted-foreground" />
        </div>
        <div className="text-lg font-semibold font-mono">
          {value} {suffix && <span className="text-[10px] text-muted-foreground font-normal">{suffix}</span>}
        </div>
        {sub && <div className="text-[11px] text-muted-foreground mt-0.5">{sub}</div>}
      </CardContent>
    </Card>
  );
}

function Th({ children, className = "" }: { children?: React.ReactNode; className?: string }) {
  return <TableHead className={`h-auto text-left px-3 py-2 font-medium text-muted-foreground uppercase tracking-wider ${className}`}>{children}</TableHead>;
}

function SortTh({
  children, active, dir, onClick, className = "",
}: { children: React.ReactNode; active: boolean; dir: "asc" | "desc"; onClick: () => void; className?: string }) {
  return (
    <TableHead aria-sort={active ? (dir === "asc" ? "ascending" : "descending") : "none"} className={`h-auto px-3 py-2 font-medium text-muted-foreground uppercase tracking-wider ${className}`}>
      <Button variant="ghost" size="sm"
        type="button" onClick={onClick}
        className={`inline-flex items-center gap-1 hover:text-foreground ${active ? "text-foreground" : ""}`}
      >
        {children}
        <ArrowUpDown className={`w-3 h-3 ${active ? "opacity-100" : "opacity-40"}`} />
        {active && <span className="text-[9px]">{dir === "asc" ? SORT_ASC : SORT_DESC}</span>}
      </Button>
    </TableHead>
  );
}
