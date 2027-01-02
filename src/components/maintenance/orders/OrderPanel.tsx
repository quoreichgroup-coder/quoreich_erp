import { useEffect, useRef, useState } from "react";
import { WarrantyNotice } from "@/components/maintenance/MaintenanceWarranties";
import { MaintenanceClaims } from "@/components/maintenance/MaintenanceClaims";
import { useEquipmentWarranties } from "@/hooks/use-maintenance-warranties";
import { needsReleaseReason } from "@/lib/maintenance-warranties";
import { OrderStepsBar, ReleaseFindingsDialog } from "@/components/maintenance/orders/ReleaseFlow";
import type { ReleaseChecksData, ReleaseFinding } from "@/lib/maintenance-release";
import { ChevronDown } from "lucide-react";
import { Link } from "react-router-dom";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { LinesTable, Section } from "@/components/maintenance/common/lines";
import { MaintenanceStatus } from "@/components/maintenance/common/status";
import { orderCommandBar, type OrderCommand } from "@/lib/maintenance-order-commands";
import { orderActions } from "@/lib/maintenance";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { OrderAnalyticsDialog, ServicesDialog } from "@/components/maintenance/MaintenanceServicesBom";
import { ApplyTaskListDialog, ChecksDialog } from "@/components/maintenance/MaintenanceTaskLists";
import { useAuth } from "@/contexts/AuthContext";
import { formatDate, formatHours, formatMoment, formatMoney, formatQuantity } from "@/components/maintenance/MaintenanceCommon";
import { Attachments } from "@/components/Attachments";
import { useAttachments } from "@/hooks/use-attachments";
import { DocumentPrintButtons } from "@/components/DocumentDetail";
import { useTenantCurrency } from "@/hooks/use-tenant-currency";
import { workOrderDocument } from "@/lib/maintenance-audit";
import { maintenanceRead, useMaintenanceOrder } from "@/hooks/use-maintenance";
import {
  CONDITION_LABEL, ORDER_STATUS_LABEL, PRIORITY_LABEL, closingBlock, eventLabel, operationIsFinal, pendingChecks, plannedBreakdown, remainingHours, returnable, shiftDates, windowDays,
  type MaintenanceOrder, type MaintenanceSetup, type MaintenanceWriteAction,
  personName,
} from "@/lib/maintenance";
import { cn } from "@/lib/utils";
import { appConfirm } from "@/lib/app-dialogs";
import { tr } from "@/i18n";
import { useRun } from "@/components/maintenance/common/lists";
import { AssignDialog, useTechnicians } from "@/components/maintenance/MaintenanceTechnicians";
import { technicianName, type MaintenanceTechnician } from "@/lib/maintenance-technicians";
import { JobCardButtons } from "@/components/maintenance/JobCard";
import { UnplannedIssuePanel } from "@/components/maintenance/orders/Picking";
import { PickListDialog } from "@/components/maintenance/orders/PickList";
import { PartMovesSection, ReturnDialog } from "@/components/maintenance/orders/PartMoves";
import { PartTabs } from "@/components/maintenance/orders/LineTabs";
import { PartsSupply, PartStatusBadge } from "@/components/maintenance/orders/PartsSupply";
import { ScheduleDialog } from "@/components/maintenance/planning/ScheduleDialog";
import { ReopenPanel, WaitBanner, WaitPanel } from "@/components/maintenance/orders/OrderWaits";
import { OrderLinks, WaitingNotice, useOrderLinks } from "@/components/maintenance/orders/OrderLinks";
import { OrderPermits, PermitBanner, useOrderPermits } from "@/components/maintenance/orders/WorkPermits";
import { OrderTree } from "@/components/maintenance/orders/OrderTree";
import {
  OrderHeaderDialog, PrepareDialog, PartsDialog, ConfirmDialog, ReverseDialog, CloseDialog, ReasonDialog, AddLinesDialog,
} from "@/components/maintenance/orders/OrderDialogs";

const AFTER: Partial<Record<MaintenanceWriteAction, string>> = { issue_parts: "parts", issue_unplanned: "parts", return_parts: "parts", request_purchase: "parts", schedule_order: "parts", save_services: "costs", set_order_analytics: "costs",
  apply_task_list: "operations", record_checks: "operations" };

export function OrderPanel({ tenantId, setup, id, onClose, startWith = null, onStarted }: {
  tenantId: string; setup: MaintenanceSetup; id: string; onClose: () => void;
  /** Commande demandée depuis la ligne de la liste (« Modifier ») : la fenêtre s'ouvre dès que l'ordre est lu. */
  startWith?: "edit" | "header" | null; onStarted?: () => void;
}) {
  const { user } = useAuth();
  const currency = useTenantCurrency();
  const order = useMaintenanceOrder(tenantId, id);
  const { run, busy } = useRun(tenantId);
  const [dialog, setDialog] = useState<OrderCommand | null>(null);
  const [tab, setTab] = useState("operations");
  const [picking, setPicking] = useState(false);
  // V504 : attente ou report proposés depuis les pièces, à la date de livraison.
  const [waitParts, setWaitParts] = useState<{ expected: string | null } | null>(null);
  const [moveTo, setMoveTo] = useState<string | null>(null);
  // V460 : motif de libération d'un ordre sur un équipement sous garantie, quand la société l'exige.
  const [releasing, setReleasing] = useState(false);
  // V467 : constats des contrôles de la société, montrés avant de libérer ; « Libérer et imprimer » ouvre la job card.
  const [findings, setFindings] = useState<ReleaseFinding[] | null>(null);
  const [printSignal, setPrintSignal] = useState(0);
  const printAfter = useRef(false);
  // V468 : après une confirmation finale, la clôture technique s'ouvre dès que l'ordre relu la propose.
  const [proposeClose, setProposeClose] = useState(false);
  const closable = Boolean(order.data) && orderCommandBar(order.data!, user?.id, setup.permissions, setup.settings.release_second_person).primary === "close";
  useEffect(() => {
    if (!proposeClose || order.isFetching) return;
    setProposeClose(false);
    if (closable) setDialog("close");
  }, [proposeClose, closable, order.isFetching]);
  // Lot E2 : opération à affecter (droit de planifier), et liste des techniciens pour lire les noms.
  const [assigning, setAssigning] = useState<{ id: string; seq: number; current: string | null; day: string | null; center: string | null } | null>(null);
  const perms = setup.permissions;
  const people = useTechnicians(tenantId, ["plan", "execute", "reports"].some((c) => perms[`maintenance.${c}`] === true));
  // L'ordre ouvert prend le focus : au téléphone il remplace la liste, au clavier et au lecteur d'écran il est annoncé.
  const title = useRef<HTMLHeadingElement>(null);
  const shown = order.data?.id;
  useEffect(() => { if (shown) title.current?.focus(); }, [shown]);
  const loaded = order.data;
  const myId = user?.id;
  useEffect(() => {
    if (!startWith || !loaded || loaded.id !== id) return;
    // La base reste juge : la commande ne s'ouvre que si la fiche la propose pour cet ordre.
    if (orderActions(loaded, myId, setup.permissions, setup.settings.release_second_person)[startWith]) setDialog(startWith);
    onStarted?.();
  }, [startWith, loaded, id, myId, setup.permissions, setup.settings.release_second_person, onStarted]);
  // Commande choisie dans le menu : lancée une fois le menu fermé, pour que la fenêtre rende ensuite le focus au menu.
  const more = useRef<HTMLButtonElement>(null);
  const picked = useRef<OrderCommand | null>(null);
  const warranty = useEquipmentWarranties(tenantId, order.data?.equipment_id);
  // Même lecture que le bloc des pièces jointes (même clé de cache) : elle donne le compte de l'onglet.
  const attachments = useAttachments("eam_work_order", id);
  const links = useOrderLinks(tenantId, id);
  const permits = useOrderPermits(tenantId, id);
  if (order.isPending) return <Card><CardContent className="pt-6 text-sm text-muted-foreground">{tr("maintenance:transactions.chargement")}</CardContent></Card>;
  if (!order.data) return <Card><CardContent role="alert" className="pt-6 text-sm text-destructive">{order.error?.message}</CardContent></Card>;
  const o = order.data;
  const bar = orderCommandBar(o, user?.id, setup.permissions, setup.settings.release_second_person);
  const base = { id: o.id, expected_version: o.version };
  // Annuler l'ordre n'annule pas ce que les Achats ont déjà en main.
  const openPurchases = (o.extra?.requisitions ?? []).filter((r) => r.status !== "rejected" && r.status !== "cancelled").map((r) => r.pr_number).join(", ");
  const close = () => { setDialog(null); setWaitParts(null); setMoveTo(null); };
  const submit = async (action: MaintenanceWriteAction, data: Record<string, unknown>, done: string) => {
    if (!await run(action, { ...base, ...data }, done)) return;
    close();
    // L'onglet suit l'action : on voit tout de suite ce qu'elle a changé.
    if (AFTER[action]) setTab(AFTER[action]);
  };

  const COMMAND: Record<OrderCommand, string> = {
    edit: tr("maintenance:transactions.preparer"), header: tr("maintenance:order_header.command"), release: tr("maintenance:transactions.liberer"), apply: tr("maintenance:transactions.appliquer_une_gamme"),
    add: tr("maintenance:audit.add_lines"), checks: tr("maintenance:transactions.saisir_les_controles"), services: tr("maintenance:transactions.prestations"),
    analytics: tr("maintenance:transactions.section_analytique"), issue: tr("maintenance:transactions.sortir_des_pieces"),
    unplanned: tr("maintenance:pick.unplanned"), return: tr("maintenance:transactions.retourner_des_pieces"), confirm: tr("maintenance:transactions.saisir_du_temps"),
    reverse: tr("maintenance:transactions.contre_passer_un_temps"), close: tr("maintenance:transactions.cloture_technique"),
    cancel: tr("maintenance:transactions.annuler_l_ordre"), purchase: tr("maintenance:transactions.demander_l_achat"),
    financial_close: tr("maintenance:transactions.cloture_financiere"),
    wait: tr(o.extra?.waiting ? "maintenance:waits.edit" : "maintenance:waits.command"), resume: tr("maintenance:waits.resume"), reopen: tr("maintenance:waits.reopen"),
  };
  // Demande d'achat et clôture financière ne se défont pas depuis cet écran : une confirmation avant d'écrire.
  const confirmed = async (question: string, action: MaintenanceWriteAction, done: string) => {
    if (await appConfirm(question)) await submit(action, {}, done);
  };
  const release = async (extra: Record<string, unknown> = {}) => {
    const done = await run("release_order", { ...base, ...extra }, tr("maintenance:messages.ordre_libere"));
    if (done && printAfter.current) setPrintSignal((n) => n + 1);
    printAfter.current = false;
    return done;
  };
  const releaseOrAskReason = (print: boolean) => {
    printAfter.current = print;
    setFindings(null);
    if (needsReleaseReason(warranty.data)) setReleasing(true);
    else void release();
  };
  const start = (c: OrderCommand) => {
    if (c === "release") {
      // Sans constat, la libération part comme avant, sans fenêtre de plus. Lecture en échec : la base reste juge.
      void maintenanceRead<ReleaseChecksData>(tenantId, "read_release_checks", { id: o.id })
        .then((r) => r.findings, () => [] as ReleaseFinding[])
        .then((found) => { if (found.length > 0) setFindings(found); else releaseOrAskReason(false); });
    }
    else if (c === "resume") void submit("resume_order", {}, tr("maintenance:waits.resumed"));
    else if (c === "purchase") void confirmed(tr("maintenance:unsaved.confirm_purchase", { number: o.number }),
      "request_purchase", tr("maintenance:messages.demande_d_achat_creee"));
    else if (c === "financial_close") void confirmed(tr("maintenance:unsaved.confirm_financial_close", { number: o.number }),
      "financial_close", tr("maintenance:messages.ordre_cloture_financierement"));
    else setDialog(c);
  };
  const inMenu = [...bar.secondary, ...bar.more];
  const button = (c: OrderCommand, main = false) => <Button key={c} size="sm" variant={main ? "default" : "outline"} className={main ? undefined : "max-md:hidden"} disabled={busy || Boolean(bar.blocked[c])}
    aria-describedby={bar.blocked[c] ? `eam-blocked-${c}` : undefined} onClick={() => start(c)}>{COMMAND[c]}</Button>;

  return <Card>
    <CardHeader className="space-y-2">
      <CardTitle ref={title} tabIndex={-1} className="scroll-mt-4 break-words leading-tight outline-none max-md:text-xl">{o.number} — {o.title}</CardTitle>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
          <MaintenanceStatus status={o.status} label={ORDER_STATUS_LABEL[o.status]} />
          {o.emergency && <span className="font-medium text-destructive" data-testid="eam-order-emergency">{tr("maintenance:quick_work.emergency")}</span>}
          <Link className="underline underline-offset-4 max-md:inline-flex max-md:min-h-11 max-md:items-center" to={`/maintenance/master-data?tab=equipment&equipment=${o.equipment_id}`}>{o.equipment_code} {o.equipment_name}</Link>
          <span>{tr("maintenance:ui.priority")} {PRIORITY_LABEL[o.priority].toLowerCase()}{o.notification_number ? tr("maintenance:tpl.from_notification", { number: o.notification_number }) : ""}</span>
        </p>
        <div className="flex flex-wrap items-center gap-1">
          <DocumentPrintButtons testId="eam-order-print" build={() => workOrderDocument(o, currency)} />
          <JobCardButtons tenantId={tenantId} order={o} openSignal={printSignal} />
          {(o.status === "released" || o.status === "in_progress") && o.materials.some((m) => Number(m.planned_quantity) > returnable(m)) && <Button type="button" size="sm" variant="outline"
            className="text-xs max-md:min-h-11" onClick={() => setPicking(true)} data-testid="eam-order-pick">{tr("maintenance:pick.button")}</Button>}
          <Button variant="ghost" size="sm" onClick={onClose}>{tr("maintenance:transactions.fermer")}</Button>
        </div>
      </div>
    </CardHeader>
    <CardContent className="space-y-5 max-md:pb-36">
      <OrderStepsBar order={o} />
      {/* Au téléphone, la barre reste fixée en bas : l'action principale et le menu, qui reprend les deux secondaires.
          Au bureau elle reste en tête de fiche : la page défile en entier, une barre collante en bas n'y tiendrait pas. */}
      {(bar.primary || inMenu.length > 0) && <div role="group" aria-label={tr("maintenance:ui.order_actions")} data-testid="eam-order-actions"
        className="flex flex-wrap gap-2 max-md:fixed max-md:inset-x-0 max-md:bottom-0 max-md:!mb-0 max-md:z-20 max-md:border-t max-md:bg-card max-md:p-3">
        {bar.primary && button(bar.primary, true)}
        {bar.secondary.map((c) => button(c))}
        {inMenu.length > 0 && <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild><Button ref={more} size="sm" variant="outline" className={bar.more.length === 0 ? "md:hidden" : undefined}>{tr("maintenance:ui.more_actions")}<ChevronDown aria-hidden="true" className="ml-1 size-4" /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end" onCloseAutoFocus={(e) => {
            e.preventDefault(); more.current?.focus();
            const c = picked.current; picked.current = null;
            if (c) start(c);
          }}>
            {inMenu.map((c) => <DropdownMenuItem key={c} className={cn("max-md:min-h-11", bar.secondary.includes(c) && "md:hidden")} disabled={busy || Boolean(bar.blocked[c])}
              data-testid={c === "add" ? "eam-add-lines" : undefined} onSelect={() => { picked.current = c; }}>{COMMAND[c]}</DropdownMenuItem>)}
          </DropdownMenuContent>
        </DropdownMenu>}
      </div>}
      {bar.blocked.release && <p id="eam-blocked-release" className="text-xs text-muted-foreground">
        {tr("maintenance:transactions.vous_avez_cree_cet_ordre_la_liberation_revient")}</p>}
      {bar.blocked.close && <p id="eam-blocked-close" className="text-xs text-muted-foreground">{bar.blocked.close === "waiting" ? tr("maintenance:waits.blocks_close") : closingBlock(o)?.length
        ? tr("maintenance:ui.blocked_operations", { list: closingBlock(o)!.map((op) => op.seq).join(", ") }) : tr("maintenance:ui.blocked_final")}</p>}
      {pendingChecks(o.operations) > 0 && <p className="text-xs text-muted-foreground">
        {pendingChecks(o.operations)} {tr("maintenance:transactions.controle_s_a_saisir_avant_la_confirmation")}</p>}
      {o.status === "technically_closed" && <p className="text-sm">{tr("maintenance:transactions.cloture")} {o.closing_notes} ·
        {o.equipment_condition ? ` ${CONDITION_LABEL[o.equipment_condition]}` : ""}</p>}
      {o.status === "cancelled" && <p className="text-sm">{tr("maintenance:transactions.annule")} {o.cancel_reason}</p>}
      {["draft", "released", "in_progress"].includes(o.status) && <WarrantyNotice tenantId={tenantId} equipmentId={o.equipment_id} />}
      {o.warranty_reason && <p className="text-sm" data-testid="eam-warranty-reason">{tr("maintenance:warranties.release_reason_shown")} {o.warranty_reason}</p>}
      {o.extra?.waiting && <WaitBanner wait={o.extra.waiting} today={setup.today} />}
      <WaitingNotice tenantId={tenantId} order={o} />
      {["released", "in_progress"].includes(o.status) && <PermitBanner data={permits.data} onOpen={() => setTab("permits")} />}
      <PartTabs label={tr("maintenance:order_sections.label")} testId="eam-order-sections" value={tab} onValueChange={setTab} tabs={[
        { key: "operations", label: tr("maintenance:transactions.operations"), count: o.operations.length, content: <>
          <OrderOperationLines o={o} people={people.data?.technicians}
            onAssign={perms["maintenance.plan"] === true && ["draft", "released", "in_progress"].includes(o.status)
              ? (op) => setAssigning({ id: op.id, seq: op.seq, current: op.assigned_to ?? null, center: op.work_center_id ?? null,
                day: op.scheduled_on ?? o.planned_start?.slice(0, 10) ?? null }) : undefined} /></> },
        // Société qui n'utilise pas les permis : l'onglet n'existe pas, sauf si l'ordre en porte déjà.
        ...(permits.data && (permits.data.enabled || permits.data.permits.length > 0) ? [{ key: "permits", label: tr("maintenance:permits.tab"), count: permits.data.permits.length,
          content: <OrderPermits tenantId={tenantId} setup={setup} order={o} data={permits.data} query={permits} /> }] : []),
        { key: "parts", label: tr("maintenance:order_sections.components"), count: o.materials.length, content: <>
          <OrderPartLines o={o} today={setup.today}
            onWait={bar.more.includes("wait") || bar.secondary.includes("wait") ? (expected) => { setWaitParts({ expected }); setDialog("wait"); } : undefined}
            onReschedule={perms["maintenance.plan"] === true ? setMoveTo : undefined} />
          <PartMovesSection tenantId={tenantId} order={o} canExecute={perms["maintenance.execute"] === true} busy={busy}
            onCancelIssue={async (issue_ids, reason) => Boolean(await run("cancel_issue", { ...base, issue_ids, reason }, tr("maintenance:part_moves.cancel_done")))} /></> },
        { key: "times", label: tr("maintenance:transactions.temps_saisis"), count: o.confirmations.length, content: <OrderTimeLines o={o} people={people.data?.technicians} /> },
        { key: "costs", label: tr("maintenance:order_sections.costs"), content: <>
          <OrderCostLines o={o} />
          <MaintenanceClaims tenantId={tenantId} setup={setup} orderId={o.id}
            orderClaimable={["released", "in_progress", "technically_closed"].includes(o.status)} /></> },
        { key: "relations", label: tr("maintenance:links.tab"), count: links.data?.links.length, content: <>
          <OrderLinks tenantId={tenantId} setup={setup} order={o} />
          <OrderTree tenantId={tenantId} setup={setup} order={o} /></> },
        { key: "attachments", label: tr("maintenance:order_sections.attachments"), count: attachments.data?.length, content: <Attachments docType="eam_work_order" docId={o.id} /> },
        { key: "history", label: tr("maintenance:transactions.historique"), count: o.events.length, content:
          <ul className="space-y-0.5 text-sm" data-testid="eam-order-history">{o.events.map((e) => <li key={e.seq}>{formatMoment(e.occurred_at)} · {personName(e.actor_name)} · {eventLabel(e.action)}{(e.action === "wait" || e.action === "reopen") && typeof e.data?.reason === "string" ? ` : ${e.data.reason}` : ""}</li>)}</ul> },
      ]} />
    </CardContent>

    {dialog === "add" && <AddLinesDialog tenantId={tenantId} setup={setup} busy={busy} onClose={close}
      onSubmit={(data) => submit("add_order_lines", data, tr("maintenance:audit.add_lines_done"))} />}
    {dialog === "analytics" && <OrderAnalyticsDialog current={{ code: o.extra?.analytic_code ?? null, name: o.extra?.analytic_name ?? null }} busy={busy} onClose={close}
      onSubmit={(data) => submit("set_order_analytics", data, tr("maintenance:messages.section_analytique_enregistree"))} />}
    {dialog === "services" && <ServicesDialog services={o.extra?.services ?? []} busy={busy} onClose={close}
      onSubmit={(data) => submit("save_services", data, tr("maintenance:messages.prestations_enregistrees"))} />}
    {dialog === "edit" && <PrepareDialog tenantId={tenantId} setup={setup} order={o} busy={busy} onClose={close}
      onSubmit={(data) => submit("save_order", data, tr("maintenance:messages.ordre_prepare"))} />}
    {dialog === "header" && <OrderHeaderDialog order={o} busy={busy} onClose={close} onAdd={bar.more.includes("add") || bar.secondary.includes("add") ? () => setDialog("add") : undefined}
      onSubmit={(data) => submit("save_order", data, tr("maintenance:order_header.saved"))} />}
    {picking && <PickListDialog tenantId={tenantId} ids={[o.id]} canIssue={setup.permissions["maintenance.execute"] === true} onClose={() => setPicking(false)} />}
    {dialog === "issue" && <PartsDialog order={o} busy={busy} onClose={close}
      onSubmit={(data) => submit("issue_parts", data, tr("maintenance:messages.pieces_sorties_du_stock"))} />}
    {dialog === "unplanned" && <UnplannedIssuePanel tenantId={tenantId} setup={setup} order={o} busy={busy} onClose={close}
      onSubmit={(_order, data) => submit("issue_unplanned", data, tr("maintenance:pick.unplanned_done"))} />}
    {dialog === "return" && <ReturnDialog tenantId={tenantId} order={o} busy={busy} onClose={close}
      onSubmit={(data) => submit("return_parts", data, tr("maintenance:messages.pieces_retournees_au_stock"))} />}
    {assigning && <AssignDialog tenantId={tenantId} seq={assigning.seq} center={assigning.center} day={assigning.day} current={assigning.current} me={user?.id} busy={busy} onClose={() => setAssigning(null)}
      onSubmit={async (userId) => {
        if (await run("assign_operation", { ...base, operation_id: assigning.id, user_id: userId }, tr("maintenance:technicians.assigned_done"))) setAssigning(null);
      }} />}
    {dialog === "confirm" && <ConfirmDialog order={o} busy={busy} onClose={close} me={user?.id} people={people.data?.technicians}
      assigneeOnly={setup.settings.assignee_only_confirms === true}
      onSubmit={async (data) => {
        if (!await run("confirm", { ...base, ...data }, tr("maintenance:messages.temps_enregistre"))) return;
        close();
        if (data.final === true) setProposeClose(true);
      }} />}
    {dialog === "reverse" && <ReverseDialog order={o} busy={busy} onClose={close}
      onSubmit={(data) => submit("reverse_confirmation", data, tr("maintenance:messages.temps_contre_passe"))} />}
    {dialog === "apply" && <ApplyTaskListDialog tenantId={tenantId} setup={setup} order={o} busy={busy} onClose={close}
      onSubmit={(d) => submit("apply_task_list", d, tr("maintenance:messages.gamme_appliquee"))} />}
    {dialog === "checks" && <ChecksDialog order={o} busy={busy} onClose={close}
      onSubmit={(d) => submit("record_checks", d, tr("maintenance:messages.controles_enregistres"))} />}
    {dialog === "close" && <CloseDialog tenantId={tenantId} order={o} setup={setup} busy={busy} onClose={close}
      onSubmit={(data) => submit("close_technical", data, tr("maintenance:messages.ordre_cloture_techniquement"))} />}
    {releasing && <ReasonDialog title={tr("maintenance:warranties.release_title", { number: o.number })} busy={busy} maxLength={500}
      help={tr("maintenance:warranties.release_help")} onClose={() => setReleasing(false)}
      onSubmit={async (reason) => { if (await release({ warranty_reason: reason })) setReleasing(false); }} />}
    {findings && <ReleaseFindingsDialog number={o.number} findings={findings} busy={busy} onClose={() => setFindings(null)}
      onRelease={releaseOrAskReason} />}
    {dialog === "wait" && <WaitPanel order={o} setup={setup} busy={busy} parts={waitParts} onClose={close}
      onSubmit={(data) => submit("wait_order", data, tr("maintenance:waits.done"))} />}
    {moveTo && <ScheduleDialog setup={setup} busy={busy} onClose={close}
      order={{ number: o.number, planned_start: o.planned_start, planned_end: o.extra?.planned_end ?? null, requires_shutdown: o.extra?.requires_shutdown ?? false }}
      {...shiftDates(o.planned_start ?? moveTo, o.extra?.planned_end ?? null, o.planned_start ? windowDays(o.planned_start, moveTo) - 1 : 0)}
      onSubmit={(data) => submit("schedule_order", data, tr("maintenance:messages.ordre_planifie"))} />}
    {dialog === "reopen" && <ReopenPanel tenantId={tenantId} order={o} busy={busy} onClose={close}
      onSubmit={(data) => submit("reopen_order", data, tr("maintenance:waits.reopened"))} />}
    {dialog === "cancel" && <ReasonDialog title={tr("maintenance:tpl.cancel_order", { number: o.number })} busy={busy} onClose={close}
      help={openPurchases ? tr("maintenance:supply.cancel_keeps_named", { list: openPurchases }) : undefined}
      onSubmit={(reason) => submit("cancel_order", { reason }, tr("maintenance:messages.ordre_annule"))} />}
  </Card>;
}

const sum = (values: (number | string)[]) => values.reduce<number>((total, v) => total + Number(v), 0);
const figure = () => ({ planned: { label: tr("maintenance:ui.planned"), numeric: true }, actual: { label: tr("maintenance:ui.actual"), numeric: true } });

/** Opérations : prévu, réel et reste côte à côte, total en dernière ligne. */
function OrderOperationLines({ o, people, onAssign }: {
  o: MaintenanceOrder; people?: MaintenanceTechnician[]; onAssign?: (op: MaintenanceOrder["operations"][number]) => void;
}) {
  const hours = plannedBreakdown(o.operations), col = figure();
  return <>
    <Section title={tr("maintenance:transactions.operations")}>
      <LinesTable label={tr("maintenance:transactions.operations")} testId="eam-order-operations" empty={tr("maintenance:transactions.aucune_operation_preparez_l_ordre")}
        columns={[{ label: tr("maintenance:ui.operation"), primary: true }, col.planned, col.actual, { label: tr("maintenance:ui.remaining"), numeric: true }]}
        rows={o.operations.map((op) => ({ key: op.id, cells: [<>
          {op.seq}. {op.description}{op.added_after_release ? ` (${tr("maintenance:audit.added_after_release")})` : ""}
          {o.status === "in_progress" && operationIsFinal(op.id, o.confirmations) && <span className="ml-2 text-xs font-medium text-success">{tr("maintenance:ui.operation_done")}</span>}
          {op.instructions && <p className="whitespace-pre-line text-xs font-normal text-muted-foreground">{op.instructions}</p>}
          {op.work_center_code && <div className="text-xs font-normal text-muted-foreground">{tr("maintenance:ui.center")} {op.work_center_code}</div>}
          <div className="flex flex-wrap items-center gap-2 text-xs font-normal text-muted-foreground" data-testid="eam-operation-assignee">
            {op.assigned_to ? (technicianName(people, op.assigned_to) ? tr("maintenance:technicians.assigned_to", { name: technicianName(people, op.assigned_to) })
              : people ? tr("maintenance:technicians.assigned_unknown") : null) : tr("maintenance:technicians.unassigned")}
            {onAssign && <Button variant="link" size="sm" className="h-auto p-0 text-xs max-md:min-h-11" onClick={() => onAssign(op)}
              aria-label={`${tr("maintenance:technicians.assign")} ${op.seq}. ${op.description}`}>{tr("maintenance:technicians.assign")}</Button>}
          </div>
          {(op.checks ?? []).length > 0 && <ul className="mt-1 text-xs font-normal" data-testid="eam-order-checks">{op.checks!.map((k) => <li key={k.id}>
            {k.label} : {k.result === "pass" ? tr("maintenance:tpl.pass_lower") : k.result === "fail" ? tr("maintenance:tpl.fail_notes", { notes: k.notes ?? "" }) : tr("maintenance:transactions.a_saisir")}
            {k.measured_value != null && ` — ${k.measured_value}${k.unit ? ` ${k.unit}` : ""}`}</li>)}</ul>}
        </>, formatHours(op.planned_hours), formatHours(op.actual_hours), formatHours(remainingHours(o, op))] }))}
        total={[tr("maintenance:ui.total"), formatHours(sum(o.operations.map((op) => op.planned_hours))), formatHours(sum(o.operations.map((op) => op.actual_hours))),
          formatHours(sum(o.operations.map((op) => remainingHours(o, op))))]} />
      {o.operations.length > 0 && <p className="mt-1 text-xs text-muted-foreground" data-testid="eam-order-hours">
        {tr("maintenance:ui.hours_breakdown", { initial: formatHours(hours.initial), added: formatHours(hours.added), revised: formatHours(hours.revised),
          variance: `${hours.variance > 0 ? "+" : ""}${formatHours(hours.variance)}` })}</p>}
    </Section>
  </>;
}

/** Pièces prévues et sorties, puis ce qui manque et ce qui est déjà demandé à l'achat. */
function OrderPartLines({ o, today, onWait, onReschedule }: {
  o: MaintenanceOrder; today: string; onWait?: (expected: string | null) => void; onReschedule?: (day: string) => void;
}) {
  const left = (planned: number, actual: number) => Math.max(0, Number(planned) - Number(actual)), col = figure();
  const open = ["draft", "released", "in_progress"].includes(o.status), availability = open ? o.extra?.availability ?? [] : [];
  // Disponible pour cet ordre : ce que les autres ordres libérés et les ventes ne réservent pas.
  const available = (m: MaintenanceOrder["materials"][number]) => availability.find((a) => a.material_id === m.id)?.available ?? m.available;
  return <>
    <Section title={tr("maintenance:transactions.pieces")}>
      <LinesTable label={tr("maintenance:transactions.pieces")} testId="eam-order-parts" empty={tr("maintenance:transactions.aucune_piece_prevue")}
        columns={[{ label: tr("maintenance:ui.part"), primary: true }, ...(open ? [{ label: tr("maintenance:supply.column") }] : []), col.planned, { label: tr("maintenance:ui.issued"), numeric: true }, { label: tr("maintenance:ui.returned"), numeric: true },
          { label: tr("maintenance:ui.to_issue"), numeric: true }, { label: tr("maintenance:ui.available"), numeric: true }]}
        rows={o.materials.map((m) => ({ key: m.id, cells: [<>{m.item_code} {m.item_name}<div className="text-xs font-normal text-muted-foreground">{m.warehouse_name}</div></>,
          ...(open ? [<PartStatusBadge key="status" availability={availability} id={m.id} />] : []), formatQuantity(m.planned_quantity), formatQuantity(m.issued_quantity), formatQuantity(m.returned_quantity), formatQuantity(left(m.planned_quantity, returnable(m))), formatQuantity(available(m))] }))} />
    </Section>
    <PartsSupply availability={availability} plannedStart={o.planned_start} today={today} waiting={Boolean(o.extra?.waiting)} onWait={onWait} onReschedule={onReschedule} />
    {/* Demandes de l'ordre entier, prestations comprises : elles ne sont pas toutes liées à une pièce. */}
    {(o.extra?.requisitions.length ?? 0) > 0 && <Section title={tr("maintenance:supply.requisitions")}><ul className="space-y-0.5 text-sm">
      {o.extra!.requisitions.map((r) => <li key={r.id}>{r.pr_number} · {tr(`maintenance:pr_status.${r.status}`, { defaultValue: r.status })}</li>)}</ul></Section>}
  </>;
}

function OrderCostLines({ o }: { o: MaintenanceOrder }) {
  const currency = useTenantCurrency();
  const services = o.extra?.services ?? [], costs = o.extra?.costs, col = figure();
  return <>
    {costs && <Section title={tr("maintenance:ui.costs")}>
      <LinesTable label={tr("maintenance:ui.costs")} testId="eam-order-costs" empty="—"
        columns={[{ label: tr("maintenance:ui.cost", { currency }), primary: true }, col.planned, col.actual, { label: tr("maintenance:ui.variance"), numeric: true }]}
        rows={([["labour", tr("maintenance:ui.labour")], ["parts", tr("maintenance:transactions.pieces")], ["services", tr("maintenance:transactions.prestations")]] as const)
          .map(([k, label]) => ({ key: k, cells: [label, formatMoney(costs.planned[k]), formatMoney(costs.actual[k]), formatMoney(costs.actual[k] - costs.planned[k])] }))}
        total={[tr("maintenance:ui.total"), formatMoney(costs.planned_total), formatMoney(costs.actual_total), formatMoney(costs.variance)]} />
      {o.extra?.analytic_code && <p className="mt-1 text-sm">{tr("maintenance:transactions.section_analytique")} : {o.extra.analytic_code}</p>}
      {o.financially_closed_at && <p className="mt-1 text-sm">{tr("maintenance:transactions.cloture_financiere_le")} {formatDate(o.financially_closed_at)}
        {o.extra?.labour_entry_piece ? tr("maintenance:tpl.entry_piece", { piece: o.extra.labour_entry_piece }) : ""}</p>}
    </Section>}
    <Section title={tr("maintenance:transactions.prestations_externes")}>
      <LinesTable label={tr("maintenance:transactions.prestations_externes")} testId="eam-order-services" empty={tr("maintenance:transactions.aucune_prestation")}
        columns={[{ label: tr("maintenance:ui.service"), primary: true }, { label: tr("maintenance:ui.supplier") }, { label: tr("maintenance:ui.quantity"), numeric: true },
          { label: tr("maintenance:ui.unit_cost", { currency }), numeric: true }, { label: tr("maintenance:ui.amount", { currency }), numeric: true }]}
        rows={services.map((v) => ({ key: v.id, cells: [v.description, v.supplier_name ?? "—", formatQuantity(v.quantity), formatMoney(v.estimated_unit_cost), formatMoney(v.quantity * v.estimated_unit_cost)] }))}
        total={[tr("maintenance:ui.total"), null, null, null, formatMoney(sum(services.map((v) => v.quantity * v.estimated_unit_cost)))]} />
    </Section>
  </>;
}

function OrderTimeLines({ o, people }: { o: MaintenanceOrder; people?: MaintenanceTechnician[] }) {
  return <>
    <Section title={tr("maintenance:transactions.temps_saisis")}>
      <LinesTable label={tr("maintenance:transactions.temps_saisis")} testId="eam-order-times" empty={tr("maintenance:transactions.aucun_temps_saisi")}
        columns={[{ label: tr("maintenance:ui.date"), whole: true, wide: true }, { label: tr("maintenance:ui.technician"), primary: true }, { label: tr("maintenance:ui.note"), wide: true }, { label: tr("maintenance:ui.hours"), numeric: true }]}
        rows={o.confirmations.map((c) => ({ key: c.id, cells: [formatDate(c.work_date), [people?.find((p) => p.id === c.technician_id)?.matricule, c.technician_name].filter(Boolean).join(" · "),
          [c.is_final && tr("maintenance:ui.final"), c.reversal_of && tr("maintenance:ui.reversal"), c.notes].filter(Boolean).join(" · ") || "—", formatHours(c.hours)] }))}
        total={[null, tr("maintenance:ui.total"), null, formatHours(sum(o.confirmations.map((c) => c.hours)))]} />
    </Section>
  </>;
}
