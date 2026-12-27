import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { ChevronRight } from "lucide-react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { HelpIcon } from "@/components/HelpIcon";
import { formatNumber } from "@/lib/locale-format";

/* Blocs communs des tableaux de bord Clients et Fournisseurs : indicateurs, graphique en barres, liste prioritaire. */
const fmt = (n: number) => formatNumber(Number(n || 0));
const compact = (n: number) => formatNumber(n, { notation: "compact", maximumFractionDigits: 1 });
const tooltip = { fontSize: 12, borderRadius: 6, border: "1px solid hsl(var(--border))", background: "hsl(var(--card))" };

export type DashboardKpi = { label: string; help: string; value: string; unit: string; alert?: boolean };
export function KpiRow({ kpis }: { kpis: DashboardKpi[] }) {
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
      {kpis.map((k) => (
        <div key={k.label} className="card-elevated min-w-0 p-4">
          <p className="text-[10px] font-medium uppercase leading-tight tracking-wider text-muted-foreground">{k.label}<HelpIcon text={k.help} /></p>
          <p className={`mt-2 break-words text-lg font-semibold tabular-nums ${k.alert ? "text-destructive" : "text-foreground"}`}>{k.value} <span className="text-xs font-normal text-muted-foreground">{k.unit}</span></p>
        </div>
      ))}
    </div>
  );
}

type Row = Record<string, string | number>;
export function BarPanel({ title, data, x, y, name, currency, detail = false }: { title: string; data: Row[]; x: string; y: string; name: string; currency: string; detail?: boolean }) {
  return (
    <div className="card-elevated min-w-0 p-4">
      <h3 className="mb-4 text-xs font-medium uppercase tracking-wider text-muted-foreground">{title} ({currency})</h3>
      <div className="h-52">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} barCategoryGap="20%">
            <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
            <XAxis dataKey={x} tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" />
            <YAxis tick={{ fontSize: 11 }} tickFormatter={compact} stroke="hsl(var(--muted-foreground))" />
            <Tooltip contentStyle={tooltip} formatter={(v: number) => [`${fmt(v)} ${currency}`, name]} />
            <Bar dataKey={y} fill="hsl(var(--primary))" radius={[3, 3, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      {detail && (
        <dl className="mt-3 grid grid-cols-2 gap-2 border-t border-border pt-3 sm:grid-cols-5">
          {data.map((d) => <div key={d[x]} className="text-center"><dt className="text-[10px] text-muted-foreground">{d[x]}</dt><dd className="text-sm font-semibold tabular-nums">{fmt(Number(d[y]))}</dd></div>)}
        </dl>
      )}
    </div>
  );
}

export function PriorityCard({ icon, title, count, empty, to, action, children }: { icon: ReactNode; title: string; count: number; empty: string; to: string; action: string; children: ReactNode }) {
  return (
    <div className="card-elevated flex min-w-0 flex-col">
      <div className="flex items-center gap-2 border-b border-border p-3">
        {icon}<h3 className="min-w-0 text-xs font-medium uppercase tracking-wider text-muted-foreground">{title}</h3>
        <span className="ml-auto rounded bg-destructive/10 px-1.5 py-0.5 text-[10px] font-semibold text-destructive">{count}</span>
      </div>
      <div className="flex-1 divide-y divide-border">{count === 0 ? <p className="p-3 text-center text-xs text-muted-foreground">{empty}</p> : children}</div>
      <Link to={to} className="flex min-h-11 items-center justify-center gap-1 border-t border-border p-2 text-xs font-medium text-primary hover:bg-muted/30">{action}<ChevronRight className="h-3 w-3" /></Link>
    </div>
  );
}
