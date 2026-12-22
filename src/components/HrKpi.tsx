import type { ComponentType, ReactNode } from "react";
import { ArrowDownRight, ArrowUpRight, Minus } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { formatDate, formatNumber } from "@/lib/locale-format";

/** Indicator card shared by the HR dashboard and reports: icon chip in the brand blue, value, optional hint line. */
export function HrKpiCard({ icon: Icon, label, value, hint, testId }: {
  icon?: ComponentType<{ className?: string }>;
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  testId?: string;
}) {
  return (
    <Card className="min-w-0" data-testid={testId}>
      <CardContent className="flex min-w-0 items-start gap-3 py-3">
        {Icon && <span aria-hidden="true" className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-md bg-primary/10 text-primary"><Icon className="h-4 w-4" /></span>}
        <div className="min-w-0">
          <div className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground break-words">{label}</div>
          <div className="mt-0.5 text-lg font-semibold leading-tight tabular-nums [overflow-wrap:anywhere]" title={typeof value === "string" ? value : undefined}>{value}</div>
          {hint && <div className="mt-0.5 text-[11px] text-muted-foreground break-words">{hint}</div>}
        </div>
      </CardContent>
    </Card>
  );
}

/**
 * Change against the previous period. Payroll cost has no « good » direction, so the colour stays neutral:
 * the arrow and the sign carry the information.
 */
export function TrendBadge({ change, against }: { change: number | null; against?: string }) {
  if (change == null) return null;
  const flat = Math.abs(change) < 0.05;
  const Icon = flat ? Minus : change > 0 ? ArrowUpRight : ArrowDownRight;
  const text = `${change > 0 && !flat ? "+" : ""}${formatNumber(change, { maximumFractionDigits: 1, minimumFractionDigits: 1 })} %`;
  return (
    <span className={cn("inline-flex items-center gap-0.5 whitespace-nowrap rounded px-1 py-px text-[11px] font-medium",
      flat ? "bg-muted text-muted-foreground" : "bg-primary/10 text-primary")} data-testid="trend-badge">
      <Icon aria-hidden="true" className="h-3 w-3" />{text}{against ? <span className="font-normal text-muted-foreground">&nbsp;vs {against}</span> : null}
    </span>
  );
}

/** Short axis label for amounts (1,2 M · 850 k), in the user's locale. */
export const compactAmount = (n: number) => formatNumber(n, { notation: "compact", maximumFractionDigits: 1 });

/** Month with its year (« déc. 2026 »): payroll trends cross years, so the month name alone is ambiguous. */
export const monthLabel = (period: string) => formatDate(`${period.slice(0, 7)}-01`, undefined, { month: "short", year: "numeric" });
