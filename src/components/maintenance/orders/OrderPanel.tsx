import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { OrderAnalyticsDialog, ServicesDialog } from "@/components/maintenance/MaintenanceServicesBom";
import { ApplyTaskListDialog, ChecksDialog } from "@/components/maintenance/MaintenanceTaskLists";
import { useAuth } from "@/contexts/AuthContext";
import { formatDate, formatHours, formatMoment, formatMoney } from "@/components/maintenance/MaintenanceCommon";
import { Attachments } from "@/components/Attachments";
import { DocumentPrintButtons } from "@/components/DocumentDetail";
import { workOrderDocument } from "@/lib/maintenance-audit";
import { useMaintenanceOrder } from "@/hooks/use-maintenance";
import {
  CONDITION_LABEL, ORDER_STATUS_LABEL, PRIORITY_LABEL, orderActions, returnable, pendingChecks, reversibleConfirmations,
  type MaintenanceSetup, type MaintenanceWriteAction,
} from "@/lib/maintenance";
import { tr } from "@/i18n";
import { useRun } from "@/components/maintenance/common/lists";
import {
  PrepareDialog, PartsDialog, ConfirmDialog, ReverseDialog, CloseDialog, ReasonDialog, AddLinesDialog,
} from "@/components/maintenance/orders/OrderDialogs";

export function OrderPanel({ tenantId, setup, id, onClose }: { tenantId: string; setup: MaintenanceSetup; id: string; onClose: () => void }) {
  const { user } = useAuth();
  const order = useMaintenanceOrder(tenantId, id);
  const { run, busy } = useRun(tenantId);
  const [dialog, setDialog] = useState<null | "edit" | "issue" | "return" | "confirm" | "close" | "cancel" | "reverse" | "apply" | "checks" | "services" | "analytics" | "add">(null);
  // L'ordre ouvert prend le focus : au téléphone il remplace la liste, au clavier et au lecteur d'écran il est annoncé.
  const title = useRef<HTMLHeadingElement>(null);
  const shown = order.data?.id;
  useEffect(() => { if (shown) title.current?.focus(); }, [shown]);
  if (order.isPending) return <Card><CardContent className="pt-6 text-sm text-muted-foreground">{tr("maintenance:transactions.chargement")}</CardContent></Card>;
  if (order.error || !order.data) return <Card><CardContent className="pt-6 text-sm text-destructive">{order.error?.message}</CardContent></Card>;
  const o = order.data;
  const actions = orderActions(o, user?.id, setup.permissions, setup.settings.release_second_person);
  const base = { id: o.id, expected_version: o.version };
  const residual = (o.extra?.availability ?? []).reduce((sum, a) => sum + Number(a.residual), 0);
  const close = () => setDialog(null);
  const submit = async (action: MaintenanceWriteAction, data: Record<string, unknown>, done: string) => {
    if (await run(action, { ...base, ...data }, done)) close();
  };

  return <Card>
    <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
      <div className="min-w-0 flex-1 basis-60">
        <CardTitle ref={title} tabIndex={-1} className="scroll-mt-4 break-words leading-tight outline-none max-md:text-xl">{o.number} — {o.title}</CardTitle>
        <p className="text-sm text-muted-foreground">{o.equipment_code} {o.equipment_name} · {ORDER_STATUS_LABEL[o.status]} {tr("maintenance:transactions.priorite_2")} {PRIORITY_LABEL[o.priority].toLowerCase()}{o.notification_number ? tr("maintenance:tpl.from_notification", { number: o.notification_number }) : ""}</p>
      </div>
      <div className="flex flex-wrap items-center gap-1">
        <DocumentPrintButtons testId="eam-order-print" build={() => workOrderDocument(o)} />
        <Button variant="ghost" size="sm" onClick={onClose}>{tr("maintenance:transactions.fermer")}</Button>
      </div>
    </CardHeader>
    <CardContent className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {actions.edit && <Button size="sm" variant="outline" onClick={() => setDialog("edit")}>{tr("maintenance:transactions.preparer")}</Button>}
        {o.status === "draft" && <Button size="sm" disabled={busy || !actions.release}
          title={actions.releaseBlockedBySod ? tr("maintenance:transactions.separation_des_taches_une_autre_personne_doit") : undefined}
          onClick={() => run("release_order", base, tr("maintenance:messages.ordre_libere"))}>{tr("maintenance:transactions.liberer")}</Button>}
        {(o.status === "draft" || o.status === "released") && <Button size="sm" variant="outline"
          disabled={busy || setup.permissions["maintenance.plan"] !== true} onClick={() => setDialog("apply")}>{tr("maintenance:transactions.appliquer_une_gamme")}</Button>}
        {(o.status === "released" || o.status === "in_progress") && <Button size="sm" variant="outline" data-testid="eam-add-lines"
          disabled={busy || setup.permissions["maintenance.plan"] !== true} onClick={() => setDialog("add")}>{tr("maintenance:audit.add_lines")}</Button>}
        {(o.status === "released" || o.status === "in_progress") && o.operations.some((op) => (op.checks ?? []).length > 0) &&
          <Button size="sm" variant="outline" disabled={busy || setup.permissions["maintenance.execute"] !== true}
            onClick={() => setDialog("checks")}>{tr("maintenance:transactions.saisir_les_controles")}</Button>}
        {(o.status === "draft" || o.status === "released" || o.status === "in_progress") && <Button size="sm" variant="outline"
          disabled={busy || setup.permissions["maintenance.plan"] !== true} onClick={() => setDialog("services")}>{tr("maintenance:transactions.prestations")}</Button>}
        {["draft", "released", "in_progress", "technically_closed"].includes(o.status) && !o.financially_closed_at &&
          <Button size="sm" variant="outline" disabled={busy || setup.permissions["maintenance.plan"] !== true}
            onClick={() => setDialog("analytics")}>{tr("maintenance:transactions.section_analytique")}</Button>}
        {actions.issue && o.materials.length > 0 && <Button size="sm" variant="outline" onClick={() => setDialog("issue")}>{tr("maintenance:transactions.sortir_des_pieces")}</Button>}
        {actions.returnParts && o.materials.some((m) => returnable(m) > 0) &&
          <Button size="sm" variant="outline" onClick={() => setDialog("return")}>{tr("maintenance:transactions.retourner_des_pieces")}</Button>}
        {actions.confirm && <Button size="sm" variant="outline" onClick={() => setDialog("confirm")}>{tr("maintenance:transactions.saisir_du_temps")}</Button>}
        {o.status === "in_progress" && reversibleConfirmations(o.confirmations).length > 0 && actions.confirm &&
          <Button size="sm" variant="ghost" onClick={() => setDialog("reverse")}>{tr("maintenance:transactions.contre_passer_un_temps")}</Button>}
        {o.status === "in_progress" && <Button size="sm" disabled={!actions.close}
          title={actions.close ? undefined : tr("maintenance:transactions.une_confirmation_finale_et_le_droit_de_cloture")}
          onClick={() => setDialog("close")}>{tr("maintenance:transactions.cloture_technique")}</Button>}
        {actions.cancel && <Button size="sm" variant="ghost" onClick={() => setDialog("cancel")}>{tr("maintenance:transactions.annuler_l_ordre")}</Button>}
        {(o.status === "draft" || o.status === "released" || o.status === "in_progress") && (residual > 0 || (o.extra?.services ?? []).length > 0) &&
          <Button size="sm" variant="outline" disabled={busy || setup.permissions["maintenance.plan"] !== true}
            title={tr("maintenance:transactions.cree_une_demande_d_achat_brouillon_pour_les")}
            onClick={() => run("request_purchase", base, tr("maintenance:messages.demande_d_achat_creee"))}>{tr("maintenance:transactions.demander_l_achat")}</Button>}
        {o.status === "technically_closed" && !o.financially_closed_at &&
          <Button size="sm" variant="outline" disabled={busy || setup.permissions["maintenance.financial_close"] !== true}
            onClick={() => run("financial_close", base, tr("maintenance:messages.ordre_cloture_financierement"))}>{tr("maintenance:transactions.cloture_financiere")}</Button>}
      </div>
      {pendingChecks(o.operations) > 0 && <p className="text-xs text-muted-foreground">
        {pendingChecks(o.operations)} {tr("maintenance:transactions.controle_s_a_saisir_avant_la_confirmation")}</p>}
      {actions.releaseBlockedBySod && <p className="text-xs text-muted-foreground">
        {tr("maintenance:transactions.vous_avez_cree_cet_ordre_la_liberation_revient")}</p>}

      <Section title={tr("maintenance:transactions.operations")}>
        {o.operations.map((op) => <li key={op.id}>{op.seq}. {op.description}{op.added_after_release ? ` (${tr("maintenance:audit.added_after_release")})` : ""} {tr("maintenance:transactions.prevu_3")} {formatHours(op.planned_hours)}{tr("maintenance:transactions.reel_2")} {formatHours(op.actual_hours)}
          {op.work_center_code && <span className="text-muted-foreground"> {tr("maintenance:transactions.poste")} {op.work_center_code}</span>}
          {(op.checks ?? []).length > 0 && <ul className="ml-4 text-xs" data-testid="eam-order-checks">{op.checks!.map((k) => <li key={k.id}>
            {k.label} : {k.result === "pass" ? tr("maintenance:tpl.pass_lower") : k.result === "fail" ? tr("maintenance:tpl.fail_notes", { notes: k.notes ?? "" }) : tr("maintenance:transactions.a_saisir")}
            {k.measured_value != null && ` — ${k.measured_value}${k.unit ? ` ${k.unit}` : ""}`}</li>)}</ul>}</li>)}
        {o.operations.length === 0 && <li className="text-muted-foreground">{tr("maintenance:transactions.aucune_operation_preparez_l_ordre")}</li>}
      </Section>
      <Section title={tr("maintenance:transactions.pieces")}>
        {o.materials.map((m) => <li key={m.id}>{m.item_code} {m.item_name} ({m.warehouse_name}{tr("maintenance:transactions.prevu_2")} {m.planned_quantity}{tr("maintenance:transactions.sorti")} {m.issued_quantity}{tr("maintenance:transactions.retourne")} {m.returned_quantity}{tr("maintenance:transactions.disponible")} {m.available}</li>)}
        {o.materials.length === 0 && <li className="text-muted-foreground">{tr("maintenance:transactions.aucune_piece_prevue")}</li>}
      </Section>
      <Section title={tr("maintenance:transactions.prestations_externes")}>
        {(o.extra?.services ?? []).map((v) => <li key={v.id}>{v.description}{v.supplier_name ? ` — ${v.supplier_name}` : ""} ·{" "}
          {v.quantity} × {formatMoney(v.estimated_unit_cost)} XOF</li>)}
        {(o.extra?.services ?? []).length === 0 && <li className="text-muted-foreground">{tr("maintenance:transactions.aucune_prestation")}</li>}
      </Section>
      {o.extra && <Section title={tr("maintenance:transactions.approvisionnement_et_couts")}>
        {o.extra.availability.filter((a) => Number(a.shortage) > 0).map((a) => <li key={a.material_id}>{a.item_code} {tr("maintenance:transactions.manque")} {a.shortage}{tr("maintenance:transactions.deja_demande")} {a.requested}{tr("maintenance:transactions.reste_a_demander")} {a.residual}</li>)}
        {o.extra.requisitions.map((r) => <li key={r.id}>{tr("maintenance:transactions.demande_d_achat")} {r.pr_number} ({r.status})</li>)}
        <li>{tr("maintenance:transactions.prevu")} {formatMoney(o.extra.costs.planned_total)} {tr("maintenance:transactions.reel")} {formatMoney(o.extra.costs.actual_total)} {tr("maintenance:transactions.ecart")} {formatMoney(o.extra.costs.variance)}{o.extra.analytic_code ? tr("maintenance:tpl.section_code", { code: o.extra.analytic_code }) : ""}</li>
        {o.financially_closed_at && <li>{tr("maintenance:transactions.cloture_financiere_le")} {formatDate(o.financially_closed_at)}
          {o.extra.labour_entry_piece ? tr("maintenance:tpl.entry_piece", { piece: o.extra.labour_entry_piece }) : ""}</li>}
      </Section>}
      <Section title={tr("maintenance:transactions.temps_saisis")}>
        {o.confirmations.map((c) => <li key={c.id}>{formatDate(c.work_date)} · {c.technician_name} · {formatHours(c.hours)}
          {c.is_final ? tr("maintenance:transactions.finale") : ""}{c.notes ? ` · ${c.notes}` : ""}</li>)}
        {o.confirmations.length === 0 && <li className="text-muted-foreground">{tr("maintenance:transactions.aucun_temps_saisi")}</li>}
      </Section>
      {o.status === "technically_closed" && <p className="text-sm">{tr("maintenance:transactions.cloture")} {o.closing_notes} ·
        {o.equipment_condition ? ` ${CONDITION_LABEL[o.equipment_condition]}` : ""}</p>}
      {o.status === "cancelled" && <p className="text-sm">{tr("maintenance:transactions.annule")} {o.cancel_reason}</p>}
      <Attachments docType="eam_work_order" docId={o.id} />
      <Section title={tr("maintenance:transactions.historique")}>
        {o.events.map((e) => <li key={e.seq}>{formatMoment(e.occurred_at)} · {e.actor_name} · {e.action}</li>)}
      </Section>
    </CardContent>

    {dialog === "add" && <AddLinesDialog setup={setup} busy={busy} onClose={close}
      onSubmit={(data) => submit("add_order_lines", data, tr("maintenance:audit.add_lines_done"))} />}
    {dialog === "analytics" && <OrderAnalyticsDialog current={{ code: o.extra?.analytic_code ?? null, name: o.extra?.analytic_name ?? null }} busy={busy} onClose={close}
      onSubmit={(data) => submit("set_order_analytics", data, tr("maintenance:messages.section_analytique_enregistree"))} />}
    {dialog === "services" && <ServicesDialog services={o.extra?.services ?? []} busy={busy} onClose={close}
      onSubmit={(data) => submit("save_services", data, tr("maintenance:messages.prestations_enregistrees"))} />}
    {dialog === "edit" && <PrepareDialog setup={setup} order={o} busy={busy} onClose={close}
      onSubmit={(data) => submit("save_order", data, tr("maintenance:messages.ordre_prepare"))} />}
    {(dialog === "issue" || dialog === "return") && <PartsDialog order={o} mode={dialog} busy={busy} onClose={close}
      onSubmit={(data) => submit(dialog === "issue" ? "issue_parts" : "return_parts", data,
        dialog === "issue" ? tr("maintenance:messages.pieces_sorties_du_stock") : tr("maintenance:messages.pieces_retournees_au_stock"))} />}
    {dialog === "confirm" && <ConfirmDialog order={o} busy={busy} onClose={close}
      onSubmit={(data) => submit("confirm", data, tr("maintenance:messages.temps_enregistre"))} />}
    {dialog === "reverse" && <ReverseDialog order={o} busy={busy} onClose={close}
      onSubmit={(data) => submit("reverse_confirmation", data, tr("maintenance:messages.temps_contre_passe"))} />}
    {dialog === "apply" && <ApplyTaskListDialog tenantId={tenantId} setup={setup} order={o} busy={busy} onClose={close}
      onSubmit={(d) => submit("apply_task_list", d, tr("maintenance:messages.gamme_appliquee"))} />}
    {dialog === "checks" && <ChecksDialog order={o} busy={busy} onClose={close}
      onSubmit={(d) => submit("record_checks", d, tr("maintenance:messages.controles_enregistres"))} />}
    {dialog === "close" && <CloseDialog setup={setup} busy={busy} onClose={close}
      onSubmit={(data) => submit("close_technical", data, tr("maintenance:messages.ordre_cloture_techniquement"))} />}
    {dialog === "cancel" && <ReasonDialog title={tr("maintenance:tpl.cancel_order", { number: o.number })} busy={busy} onClose={close}
      onSubmit={(reason) => submit("cancel_order", { reason }, tr("maintenance:messages.ordre_annule"))} />}
  </Card>;
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return <div><h3 className="mb-1 text-sm font-semibold">{title}</h3><ul className="space-y-0.5 text-sm">{children}</ul></div>;
}
