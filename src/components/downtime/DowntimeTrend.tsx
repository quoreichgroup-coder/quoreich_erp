import { Area, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { percentText, type DowntimeReportData } from "@/lib/downtime-report";

/** Disponibilité par jour de production. Un jour mal prouvé montre sa fourchette ; sans aucune preuve il reste vide. */
export default function DowntimeTrend({ days, label, rangeLabel, showDay }: { days: DowntimeReportData["days"]; label: string; rangeLabel: string; showDay: (day: string) => string }) {
  const tick = { fontSize: 12, fill: "hsl(var(--muted-foreground))" };
  return <ResponsiveContainer width="100%" height={260}><ComposedChart data={days.map((day) => ({ ...day, range: day.availability_low === null ? null : [day.availability_low, day.availability_high] }))} margin={{ top: 8, right: 16, bottom: 0, left: 0 }} accessibilityLayer>
    <CartesianGrid vertical={false} stroke="hsl(var(--border))" />
    <XAxis dataKey="day" tickFormatter={showDay} tick={tick} stroke="hsl(var(--border))" minTickGap={24} />
    <YAxis domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} tickFormatter={(value: number) => `${value} %`} tick={tick} stroke="hsl(var(--border))" width={52} />
    <Tooltip labelFormatter={(day) => showDay(String(day))} formatter={(value, name) => [(Array.isArray(value) ? value : [value]).map((one) => percentText(Number(one))).join(" – "), name]}
      contentStyle={{ background: "hsl(var(--popover))", color: "hsl(var(--popover-foreground))", border: "1px solid hsl(var(--border))", borderRadius: 6 }} />
    <Area type="linear" dataKey="range" name={rangeLabel} stroke="hsl(var(--primary))" strokeOpacity={0.4} fill="hsl(var(--primary))" fillOpacity={0.15}
      connectNulls={false} isAnimationActive={false} dot={{ r: 2, fill: "hsl(var(--primary))" }} />
    <Line type="linear" dataKey="availability" name={label} stroke="hsl(var(--primary))" strokeWidth={2} connectNulls={false} isAnimationActive={false}
      dot={{ r: 4, fill: "hsl(var(--primary))", stroke: "hsl(var(--card))", strokeWidth: 2 }} activeDot={{ r: 6 }} />
  </ComposedChart></ResponsiveContainer>;
}
