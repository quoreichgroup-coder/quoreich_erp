import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader2 } from "lucide-react";
import { tr } from "@/i18n";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ExportMenu } from "@/components/ExportMenu";
import { exportTable } from "@/lib/table-export";
import { formatNumber } from "@/lib/locale-format";
import { useGlAutomationBaseline } from "@/hooks/use-gl-automation";
import { useCurrentFiscalYear } from "@/components/FiscalYearLabel";
import { byJournal, byMonth, overall, ORIGINS, type Group } from "@/lib/gl-automation";

const yearStart = () => `${new Date().getFullYear()}-01-01`;
const today = () => new Date().toISOString().slice(0, 10);
const share = (g: Group) => (g.manualShare === null ? tr("gl:automation.not_available") : formatNumber(g.manualShare / 100, { style: "percent", maximumFractionDigits: 1 }));

/** WP31 : part des écritures saisies à la main, par mois et par journal (mesure de base, aucune cible imposée). */
export function GLAutomationBaseline() {
  useTranslation("gl");
  // Période par défaut : l'exercice en cours jusqu'à aujourd'hui, sinon l'année civile ; une saisie l'emporte.
  const fy = useCurrentFiscalYear();
  const [picked, setPicked] = useState<{ from?: string; to?: string }>({});
  const from = picked.from ?? fy?.start_date ?? yearStart();
  const to = picked.to ?? today();
  const setFrom = (v: string) => setPicked((p) => ({ ...p, from: v }));
  const setTo = (v: string) => setPicked((p) => ({ ...p, to: v }));
  const q = useGlAutomationBaseline(from, to);
  const rows = useMemo(() => q.data ?? [], [q.data]);
  const all = overall(rows);
  const months = byMonth(rows);
  const journals = byJournal(rows);

  const columns = [
    { key: "key" as const, header: "" },
    ...ORIGINS.map((o) => ({ key: o, header: tr(`gl:automation.origin_${o}`) })),
    { key: "total" as const, header: tr("gl:automation.total") },
    { key: "share" as const, header: tr("gl:automation.manual_share") },
  ];
  const exportRows = (groups: Group[], label: string) => groups.map((g) => ({ ...g, key: g.key, share: g.manualShare === null ? "" : Number(g.manualShare.toFixed(1)), section: label }));

  return (
    <section className="space-y-4" data-testid="gl-automation-baseline" aria-labelledby="gl-automation-title">
      <div className="space-y-1">
        <h3 id="gl-automation-title" className="text-sm font-semibold text-foreground">{tr("gl:automation.title")}</h3>
        <p className="text-xs text-muted-foreground max-w-3xl">{tr("gl:automation.intro")}</p>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1"><Label htmlFor="gl-automation-from" className="text-xs">{tr("gl:automation.from")}</Label>
          <Input id="gl-automation-from" type="date" className="h-8 w-40" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
        <div className="space-y-1"><Label htmlFor="gl-automation-to" className="text-xs">{tr("gl:automation.to")}</Label>
          <Input id="gl-automation-to" type="date" className="h-8 w-40" value={to} onChange={(e) => setTo(e.target.value)} /></div>
        <ExportMenu size="sm" variant="outline" className="h-8 text-xs" data-testid="btn-export-gl-automation" disabled={rows.length === 0}
          onPick={(f) => exportTable(f, [...exportRows(months, tr("gl:automation.by_month")), ...exportRows(journals, tr("gl:automation.by_journal"))],
            [{ key: "section", header: "" }, ...columns.map((c) => ({ key: c.key, header: c.header || tr("gl:automation.group") }))],
            `mesure-saisie-${from}-${to}`, tr("gl:automation.title"))}>
          {tr("gl:automation.export")}
        </ExportMenu>
      </div>
      {q.isPending && <p className="text-xs text-muted-foreground flex items-center gap-1" role="status"><Loader2 className="w-3 h-3 animate-spin" /> {tr("gl:automation.loading")}</p>}
      {q.error && <p className="text-xs text-destructive" role="alert">{(q.error as Error).message}</p>}
      {!q.isPending && !q.error && (rows.length === 0
        ? <p className="text-xs text-muted-foreground">{tr("gl:automation.empty")}</p>
        : <>
          <p className="text-sm" role="status" data-testid="gl-automation-overall">
            {tr("gl:automation.overall", { manual: formatNumber(all.manual), total: formatNumber(all.total), share: share(all) })}
          </p>
          <Grid title={tr("gl:automation.by_journal")} first={tr("gl:automation.journal")} groups={journals} />
          <Grid title={tr("gl:automation.by_month")} first={tr("gl:automation.month")} groups={months} />
        </>)}
    </section>
  );
}

function Grid({ title, first, groups }: { title: string; first: string; groups: Group[] }) {
  return (
    <div className="bg-card border border-border rounded-lg overflow-x-auto">
      <table className="w-full text-xs" aria-label={title}>
        <caption className="text-left text-xs font-semibold px-3 py-2">{title}</caption>
        <thead><tr className="border-b border-border text-muted-foreground">
          <th scope="col" className="text-left px-3 py-2 whitespace-nowrap">{first}</th>
          {ORIGINS.map((o) => <th key={o} scope="col" className="text-right px-3 py-2 whitespace-nowrap">{tr(`gl:automation.origin_${o}`)}</th>)}
          <th scope="col" className="text-right px-3 py-2 whitespace-nowrap">{tr("gl:automation.total")}</th>
          <th scope="col" className="text-right px-3 py-2 whitespace-nowrap">{tr("gl:automation.manual_share")}</th>
        </tr></thead>
        <tbody>{groups.map((g) => (
          <tr key={g.key} className="border-b border-border last:border-0">
            <th scope="row" className="text-left px-3 py-1.5 font-mono font-medium whitespace-nowrap">{g.key}</th>
            {ORIGINS.map((o) => <td key={o} className="text-right px-3 py-1.5 tabular-nums">{formatNumber(g[o])}</td>)}
            <td className="text-right px-3 py-1.5 tabular-nums font-medium">{formatNumber(g.total)}</td>
            <td className="text-right px-3 py-1.5 tabular-nums font-medium">{share(g)}</td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}
