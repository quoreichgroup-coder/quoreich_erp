import { useState } from "react";
import { Link } from "react-router-dom";
import { FieldSelect, formatDate, LoadError } from "@/components/maintenance/MaintenanceCommon";
import { controlLink } from "@/components/maintenance/common/control-table";
import { LinesTable, Section } from "@/components/maintenance/common/lines";
import { MaintenanceStatus } from "@/components/maintenance/common/status";
import { SidePanel, TextField } from "@/components/maintenance/MaintenanceForms";
import { Button } from "@/components/ui/button";
import { useMaintenanceOrderList, useMaintenanceRead, useMaintenanceRun } from "@/hooks/use-maintenance";
import { ORDER_STATUS_LABEL, type MaintenanceOrder, type MaintenanceSetup } from "@/lib/maintenance";
import { LINK_KINDS, parseLag, type LinkKind, type OrderLink, type SuccessorMove } from "@/lib/maintenance-order-links";
import { appConfirm } from "@/lib/app-dialogs";
import { tr } from "@/i18n";

const t = (key: string, vars?: Record<string, unknown>) => tr(`maintenance:links.${key}`, vars);
const OPEN = ["draft", "released", "in_progress"];
const dates = (start: string | null, end: string | null) => (start ? `${formatDate(start)} → ${formatDate(end ?? start)}` : t("undated"));

export const useOrderLinks = (tenantId: string, id?: string, enabled = true) =>
  useMaintenanceRead<{ links: OrderLink[] }>(tenantId, "read_order_links", id ? { id } : {}, enabled);

/** « Fin → début, 2 jours après » : le type et le décalage en une phrase. */
export const linkText = (l: { kind: LinkKind; lag_days: number }) => `${t(`kind_${l.kind}`)}${l.lag_days > 0 ? `, ${t("lag_n", { n: l.lag_days })}` : ""}`;

/** Relations logiques d'un ordre : ce qu'il attend, ce qui l'attend, et le recalage des suivants à la demande. */
export function OrderLinks({ tenantId, setup, order }: { tenantId: string; setup: MaintenanceSetup; order: MaintenanceOrder }) {
  const query = useOrderLinks(tenantId, order.id);
  const { run, busy } = useMaintenanceRun(tenantId);
  const [dialog, setDialog] = useState<"add" | "realign" | null>(null);
  const links = query.data?.links ?? [];
  const canPlan = setup.permissions["maintenance.plan"] === true, open = OPEN.includes(order.status);
  const followed = links.some((l) => l.predecessor.id === order.id && OPEN.includes(l.successor.status));
  return <Section title={t("title")}>
    <div className="space-y-3" data-testid="eam-order-links">
      <LoadError query={query} />
      <LinesTable label={t("title")} empty={query.isPending ? tr("maintenance:transactions.chargement") : t("empty")}
        columns={[{ label: t("order"), primary: true }, { label: t("role") }, { label: t("relation") }, { label: tr("maintenance:planning.statut") },
          { label: tr("maintenance:ui.dates"), wide: true }, ...(canPlan ? [{ label: tr("maintenance:planning.actions") }] : [])]}
        rows={links.map((l) => { const before = l.successor.id === order.id, other = before ? l.predecessor : l.successor; return { key: l.id, cells: [
          <><Link className={controlLink} to={{ search: `?tab=orders&order=${other.id}` }}>{other.number}</Link>
            <span className="block font-normal text-muted-foreground">{other.title} · {other.equipment_code}</span></>,
          t(before ? "before" : "after"), linkText(l), <MaintenanceStatus status={other.status} label={ORDER_STATUS_LABEL[other.status]} />,
          <>{dates(other.planned_start, other.planned_end)}
            {l.conflict && <span className="block text-xs font-semibold text-destructive">{t("too_early", { number: l.successor.number, date: formatDate(l.earliest) })}</span>}</>,
          ...(canPlan ? [<Button size="sm" variant="ghost" disabled={busy} aria-label={t("remove_n", { number: other.number })} onClick={async () => {
            if (await appConfirm(t("remove_confirm", { predecessor: l.predecessor.number, successor: l.successor.number }))) await run("delete_order_link", { id: l.id }, t("removed"));
          }}>{tr("maintenance:transactions.retirer")}</Button>] : []),
        ] }; })} />
      {canPlan && open && <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" disabled={busy} onClick={() => setDialog("add")}>{t("add")}</Button>
        {followed && <Button size="sm" variant="outline" disabled={busy} onClick={() => setDialog("realign")}>{t("realign")}</Button>}
      </div>}
      <p className="text-xs text-muted-foreground">{t("help")}</p>
    </div>
    {dialog === "add" && <OrderLinkPanel tenantId={tenantId} order={order} onClose={() => setDialog(null)} />}
    {dialog === "realign" && <RealignPanel tenantId={tenantId} setup={setup} order={order} onClose={() => setDialog(null)} />}
  </Section>;
}

type OrderRef = { id: string; number: string; title: string };

/** Pose une relation : depuis la fiche d'un ordre, ou entre deux ordres reliés à la souris dans le Gantt. */
export function OrderLinkPanel({ tenantId, order, successor, onClose }: { tenantId: string; order: OrderRef; successor?: OrderRef; onClose: () => void }) {
  const list = useMaintenanceOrderList(tenantId, { search: "", status: OPEN.join(",") }, !successor);
  const { run, busy } = useMaintenanceRun(tenantId);
  const [role, setRole] = useState<"before" | "after">(successor ? "after" : "before");
  const [other, setOther] = useState(successor?.id ?? "");
  const [kind, setKind] = useState<LinkKind>("finish_start");
  const [lag, setLag] = useState("");
  const days = parseLag(lag);
  return <SidePanel title={t("add")} busy={busy} onClose={onClose} testId="eam-order-link" footer={<Button disabled={busy || !other || days === null} onClick={async () => {
    const pair = role === "before" ? { predecessor_id: other, successor_id: order.id } : { predecessor_id: order.id, successor_id: other };
    if (await run("save_order_link", { ...pair, kind, lag_days: days }, t("saved"))) onClose();
  }}>{tr("maintenance:transactions.enregistrer")}</Button>}>
    {successor ? <p className="text-sm">{t("between", { predecessor: `${order.number} ${order.title}`, successor: `${successor.number} ${successor.title}` })}</p> : <>
      <p className="text-sm font-medium">{order.number} — {order.title}</p>
      <FieldSelect id="eam-link-role" label={t("role_question")} value={role} onChange={(v) => setRole(v as "before" | "after")}
        options={[{ value: "before", label: t("role_before") }, { value: "after", label: t("role_after") }]} />
      <LoadError query={list} />
      <FieldSelect id="eam-link-order" label={`${t("order")} *`} value={other} onChange={setOther} placeholder={tr("maintenance:transactions.choisir")}
        options={(list.data?.rows ?? []).filter((o) => o.id !== order.id).map((o) => ({ value: o.id, label: `${o.number} — ${o.title} (${o.equipment_code})` }))} /></>}
    <FieldSelect id="eam-link-kind" label={t("kind")} value={kind} onChange={(v) => setKind(v as LinkKind)} options={LINK_KINDS.map((k) => ({ value: k, label: t(`kind_${k}`) }))} />
    <p className="text-xs text-muted-foreground">{t(`kind_${kind}_help`)}</p>
    <TextField id="eam-link-lag" label={t("lag")} value={lag} onChange={setLag} />
    {days === null && <p role="status" className="text-xs text-destructive">{t("lag_invalid")}</p>}
  </SidePanel>;
}

/** Recalage des suivants : les nouvelles dates sont montrées avant d'être écrites ; rien ne bouge tout seul. */
function RealignPanel({ tenantId, setup, order, onClose }: { tenantId: string; setup: MaintenanceSetup; order: OrderRef; onClose: () => void }) {
  const query = useMaintenanceRead<{ moves: SuccessorMove[] }>(tenantId, "read_successor_moves", { id: order.id });
  const { run, busy } = useMaintenanceRun(tenantId);
  const [reason, setReason] = useState("");
  const [comment, setComment] = useState("");
  const moves = query.data?.moves ?? [];
  const reasons = setup.references.filter((r) => r.kind === "postponement_reason" && r.active);
  // Donner une première date n'est pas un report : aucun motif n'est demandé.
  const postponed = moves.some((m) => m.old_start !== null);
  return <SidePanel title={t("realign_title", { number: order.number })} busy={busy} onClose={onClose} testId="eam-realign"
    footer={moves.length > 0 && <Button disabled={busy || query.isFetching || (postponed && !reason)} onClick={async () => {
      if (await run("realign_successors", { id: order.id, moves, reason_id: reason || null, comment: comment.trim() || null }, t("realigned"))) onClose();
    }}>{t("realign_apply", { n: moves.length })}</Button>}>
    <LoadError query={query} />
    <LinesTable label={t("realign")} empty={query.isPending ? tr("maintenance:transactions.chargement") : t("realign_none")}
      columns={[{ label: t("order"), primary: true }, { label: t("old_dates") }, { label: t("new_dates") }]}
      rows={moves.map((m) => ({ key: m.id, cells: [`${m.number} ${m.title}`, dates(m.old_start, m.old_end), <span className="font-semibold">{dates(m.new_start, m.new_end)}</span>] }))} />
    {postponed && <><FieldSelect id="eam-realign-reason" label={tr("maintenance:planning.motif_de_report")} value={reason} onChange={setReason} placeholder={tr("maintenance:transactions.choisir")}
      options={reasons.map((r) => ({ value: r.id, label: r.label }))} />
      {reasons.length === 0 && <p className="text-xs text-muted-foreground">{tr("maintenance:planning.aucun_motif_de_report_ajoutez_en_dans")}</p>}
      <TextField id="eam-realign-comment" label={tr("maintenance:planning.commentaire")} value={comment} onChange={setComment} /></>}
  </SidePanel>;
}

/** Sur un ordre ouvert : ce qu'il attend encore, dit avant de commencer. C'est une information, pas un blocage. */
export function WaitingNotice({ tenantId, order }: { tenantId: string; order: MaintenanceOrder }) {
  const waiting = (useOrderLinks(tenantId, order.id).data?.links ?? []).filter((l) => l.successor.id === order.id && l.waiting);
  if (waiting.length === 0) return null;
  return <p className="rounded-md border border-brand-accent bg-brand-accent/10 p-2 text-sm" role="note" data-testid="eam-order-waiting">
    {t("waiting", { list: waiting.map((l) => t(l.kind === "start_start" ? "waiting_start" : "waiting_end", { number: l.predecessor.number })).join(", ") })}</p>;
}
