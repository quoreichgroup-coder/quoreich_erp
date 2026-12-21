import type { ReactNode } from "react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";

export interface LineColumn { label: string; numeric?: boolean; primary?: boolean; wide?: boolean; /** Numéro ou date : jamais coupé. */ whole?: boolean }

/** Lignes d'un document : tableau dès 768 px, une fiche par ligne au téléphone, total en dernière ligne. */
export function LinesTable({ label, columns, rows, total, empty, testId }: {
  label: string; columns: LineColumn[]; rows: { key: string; cells: ReactNode[] }[]; total?: ReactNode[]; empty: string; testId?: string;
}) {
  if (rows.length === 0) return <p className="text-sm text-muted-foreground" data-testid={testId}>{empty}</p>;
  const cells = (values: ReactNode[]) => values.map((v, i) => <TableCell key={i}
    className={cn(columns[i].whole && "whitespace-nowrap md:max-lg:text-xs", columns[i].numeric && "md:whitespace-nowrap md:text-right", (v === null || v === undefined) && "max-md:hidden")}>{v}</TableCell>);
  return <div data-testid={testId}><Table aria-label={label} className="md:[&_:is(td,th)]:px-2 md:[&_td]:py-2 md:[&_th]:h-9"
    mobileColumns={columns.map((c) => ({ label: c.label, kind: c.primary ? "primary" as const : undefined, wide: c.wide }))}>
    <TableHeader><TableRow>{columns.map((c) => <TableHead key={c.label} className={c.numeric ? "md:text-right" : undefined}>{c.label}</TableHead>)}</TableRow></TableHeader>
    <TableBody>
      {rows.map((r) => <TableRow key={r.key}>{cells(r.cells)}</TableRow>)}
      {total && <TableRow className="bg-muted/50 font-semibold">{cells(total)}</TableRow>}
    </TableBody>
  </Table></div>;
}

export function Section({ id, title, action, children }: { id?: string; title: string; action?: ReactNode; children: ReactNode }) {
  return <section id={id} aria-label={title} tabIndex={id ? -1 : undefined} className="scroll-mt-4 outline-none">
    <div className="mb-2 flex flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-semibold">{title}</h3>{action}</div>
    {children}
  </section>;
}
