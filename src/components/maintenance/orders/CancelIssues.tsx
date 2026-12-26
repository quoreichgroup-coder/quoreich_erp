import { useState } from "react";
import { Link } from "react-router-dom";
import { controlLink } from "@/components/maintenance/common/control-table";
import { GridNoMatch, GridStatus, useGrid } from "@/components/maintenance/common/grid";
import { usePaged } from "@/components/maintenance/common/lists";
import { FieldSelect, formatDate, formatMoment, formatQuantity, LoadError } from "@/components/maintenance/MaintenanceCommon";
import { SidePanel } from "@/components/maintenance/MaintenanceForms";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { useMaintenanceRead, useMaintenanceRun } from "@/hooks/use-maintenance";
import { personName } from "@/lib/maintenance";
import { type IssueLine, pickState, type RecentIssues as Recent, type RecentPick } from "@/lib/maintenance-part-moves";
import { cn } from "@/lib/utils";
import { tr } from "@/i18n";

const t = (key: string, vars?: Record<string, unknown>) => tr(`maintenance:part_moves.${key}`, vars);
const PERIODS = [7, 30, 90, 365];

/** Annuler une sortie enregistrée (V502) : les lignes cochées reviennent toutes au stock, ou aucune, avec un seul motif. */
export function CancelIssuePanel({ title, lines, checked, busy, onClose, onSubmit }: {
  title: string; lines: IssueLine[]; checked: string[]; busy: boolean; onClose: () => void; onSubmit: (issueIds: string[], reason: string) => void;
}) {
  const [ids, setIds] = useState(checked);
  const [reason, setReason] = useState("");
  return <SidePanel busy={busy} onClose={onClose} testId="eam-cancel-issue" title={title} cancelLabel={tr("maintenance:transactions.fermer")}
    footer={<Button disabled={busy || ids.length === 0 || !reason.trim()} onClick={() => onSubmit(ids, reason.trim())}>{t("cancel_submit", { n: ids.length })}</Button>}>
    <p className="text-sm text-muted-foreground">{t("cancel_help")}</p>
    <fieldset className="min-w-0 rounded-md border p-3">
      <legend className="px-1 text-sm font-medium">{t("cancel_lines")}</legend>
      {lines.map((l) => <label key={l.id} className={cn("flex min-h-9 items-center gap-2 text-sm max-md:min-h-11", l.cancellable ? "cursor-pointer" : "text-muted-foreground")}>
        <Checkbox checked={ids.includes(l.id)} disabled={!l.cancellable} onCheckedChange={(on) => setIds((old) => (on === true ? [...old, l.id] : old.filter((x) => x !== l.id)))} />
        <span className="min-w-0 flex-1 break-words">{l.item_code} {l.item_name}{!l.cancellable && <span className="block text-xs">{t(l.cancelled ? "cancelled" : "not_cancellable")}</span>}</span>
        <span className="whitespace-nowrap">{formatQuantity(l.quantity)}{l.unit ? ` ${l.unit}` : ""}</span></label>)}
    </fieldset>
    <div className="space-y-1"><Label htmlFor="eam-cancel-reason">{tr("maintenance:pick.reason")} *</Label>
      <Textarea id="eam-cancel-reason" rows={2} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} /></div>
  </SidePanel>;
}

/** Sorties récentes : le magasinier retrouve ce qu'il vient de sortir et corrige une erreur sans ouvrir l'ordre. */
export function RecentIssues({ tenantId, canIssue }: { tenantId: string; canIssue: boolean }) {
  const [days, setDays] = useState("30");
  const query = useMaintenanceRead<Recent>(tenantId, "read_recent_issues", { days: Number(days) });
  const { run, busy } = useMaintenanceRun(tenantId);
  const [open, setOpen] = useState<RecentPick | null>(null);
  const picks = query.data?.picks ?? [];
  const grid = useGrid<RecentPick>("picking-recent", [
    { key: "at", label: t("recorded"), kind: "primary", text: (p) => formatMoment(p.created_at), sort: (p) => p.created_at,
      cell: (p) => <><span className="whitespace-nowrap">{formatMoment(p.created_at)}</span><div className="text-xs font-normal text-muted-foreground">{personName(p.by)}</div></> },
    { key: "order", label: tr("maintenance:pick.order"), text: (p) => `${p.order_number} ${p.order_title}`, sort: (p) => p.order_number,
      cell: (p) => <><Link className={cn(controlLink, "font-mono text-xs")} to={{ search: `?tab=orders&order=${p.order_id}` }}>{p.order_number}</Link><div>{p.order_title}</div></> },
    { key: "items", label: t("items"), wide: true, text: (p) => p.lines.map((l) => `${formatQuantity(l.quantity)} × ${l.item_code}`).join(", ") },
    { key: "warehouses", label: tr("maintenance:pick.warehouse"), filter: "values", text: (p) => p.warehouses },
    { key: "day", label: tr("maintenance:pick.movement_date"), text: (p) => formatDate(p.movement_date), sort: (p) => p.movement_date },
    { key: "state", label: t("state"), filter: "values", text: (p) => t(`state_${pickState(p.lines)}`) },
    { key: "actions", label: tr("maintenance:planning.actions"), kind: "actions", pin: "end", headClassName: "md:sticky md:right-0 md:bg-card md:text-right", cellClassName: "md:sticky md:right-0 md:bg-card md:text-right",
      cell: (p) => (canIssue && p.lines.some((l) => l.cancellable) ? <Button size="sm" variant="outline" disabled={busy} onClick={() => setOpen(p)}>
        {t("cancel_issue")}<span className="sr-only"> {p.order_number}</span></Button> : null) },
  ], picks);
  const paged = usePaged(grid.rows);
  return <div className="space-y-3" data-testid="eam-recent-issues">
    <p className="text-sm text-muted-foreground">{t("recent_help")}</p>
    <div className="max-w-56"><FieldSelect id="eam-recent-days" label={t("period")} value={days} onChange={setDays}
      options={PERIODS.map((n) => ({ value: String(n), label: t("last_days", { n }) }))} /></div>
    <LoadError query={query} />
    {query.data?.truncated && <p role="status" className="text-sm">{t("truncated")}</p>}
    <GridStatus grid={grid} />{paged.search}
    <Table aria-label={t("recent")} mobileColumns={grid.mobileColumns}>
      <TableHeader><TableRow>{grid.heads()}</TableRow></TableHeader>
      <TableBody>
        {paged.rows.map((p) => <TableRow key={p.id}>{grid.cells(p)}</TableRow>)}
        <GridNoMatch grid={grid} />
        {picks.length === 0 && <TableRow><TableCell colSpan={grid.span} className="text-center text-muted-foreground">
          {query.isPending ? tr("maintenance:planning.chargement") : t("recent_empty")}</TableCell></TableRow>}
      </TableBody>
    </Table>
    {paged.bar}
    {open && <CancelIssuePanel title={t("cancel_pick_title", { number: open.order_number })} lines={open.lines} busy={busy}
      checked={open.lines.filter((l) => l.cancellable).map((l) => l.id)} onClose={() => setOpen(null)}
      onSubmit={(issue_ids, reason) => { void run("cancel_issue", { id: open.order_id, expected_version: open.order_version, issue_ids, reason }, t("cancel_done"))
        .then((ok) => { if (ok) setOpen(null); }); }} />}
  </div>;
}
