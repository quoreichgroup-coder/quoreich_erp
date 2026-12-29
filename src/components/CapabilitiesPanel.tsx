import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { useCapabilities, useCapabilityAction, type CapabilityAction, type CapabilityOverview, type CapabilityState } from "@/hooks/use-capabilities";
import { useLocaleFormat } from "@/hooks/use-locale-format";
import { errorText } from "@/i18n/errors";

/** Fonctionnalités par module (V570) : demande, décision par une autre personne, mise en service. La base contrôle tout. */
export function CapabilitiesPanel() {
  const { t } = useTranslation(["settings", "common", "modules"]);
  const { dateTime } = useLocaleFormat();
  const { data, error, isPending, refetch } = useCapabilities();
  const run = useCapabilityAction();
  const [action, setAction] = useState<CapabilityAction | null>(null);
  const moduleLabel = (code: string) => t(`modules:catalog.${code}.label`, { defaultValue: code });

  if (error) return <div role="alert" className="space-y-2 text-sm"><p>{errorText(error)}</p>
    <Button variant="outline" onClick={() => void refetch()}>{t("common:actions.retry")}</Button></div>;
  if (isPending) return <p role="status" className="text-sm text-muted-foreground">{t("capabilities.loading")}</p>;

  return <div className="space-y-4">
    <Card>
      <CardHeader><CardTitle className="text-base">{t("capabilities.title")}</CardTitle><CardDescription>{t("capabilities.hint")}</CardDescription></CardHeader>
      <CardContent>
        <ul aria-label={t("capabilities.title")} className="divide-y divide-border">
          {data.states.map((state) => <StateRow key={`${state.capability}/${state.module}`} state={state} data={data} moduleLabel={moduleLabel(state.module)}
            busy={run.isPending} onAction={(next) => (next.type === "withdraw" || next.type === "enable" ? run.mutate({ action: next, reason: "" }) : setAction(next))} />)}
        </ul>
      </CardContent>
    </Card>
    {data.can.audit && <Card>
      <CardHeader><CardTitle className="text-base">{t("capabilities.journal")}</CardTitle><CardDescription>{t("capabilities.journal_hint")}</CardDescription></CardHeader>
      <CardContent className="overflow-x-auto">
        {data.events.length === 0 ? <p className="text-sm text-muted-foreground">{t("capabilities.journal_empty")}</p>
          : <Table aria-label={t("capabilities.journal")}>
            <TableHeader><TableRow><TableHead>{t("capabilities.date")}</TableHead><TableHead>{t("capabilities.module")}</TableHead><TableHead>{t("capabilities.event")}</TableHead>
              <TableHead>{t("capabilities.person")}</TableHead><TableHead>{t("capabilities.reason")}</TableHead></TableRow></TableHeader>
            <TableBody>{data.events.map((e) => <TableRow key={e.seq}><TableCell className="whitespace-nowrap">{dateTime(e.created_at)}</TableCell><TableCell>{moduleLabel(e.module)}</TableCell>
              <TableCell>{t(`capabilities.events.${e.action}`)}</TableCell><TableCell>{e.actor_name ?? "—"}</TableCell><TableCell className="break-words">{e.reason ?? "—"}</TableCell></TableRow>)}</TableBody>
          </Table>}
      </CardContent>
    </Card>}
    {action && <ReasonDialog action={action} moduleLabel={moduleLabel(action.state.module)} pending={run.isPending} onClose={() => setAction(null)}
      onSubmit={(reason) => run.mutate({ action, reason }, { onSuccess: () => setAction(null) })} />}
  </div>;
}

function StateRow({ state, data, moduleLabel, busy, onAction }: {
  state: CapabilityState; data: CapabilityOverview; moduleLabel: string; busy: boolean; onAction: (action: CapabilityAction) => void;
}) {
  const { t } = useTranslation("settings");
  const { can } = data;
  const mine = data.requests.filter((r) => r.capability === state.capability && r.module === state.module);
  const open = mine.find((r) => r.status === "pending" || r.status === "approved");
  const last = mine[0];
  const status = state.enabled ? "enabled" : !state.module_active ? "module_off" : open ? open.status : "disabled";
  const button = (label: string, action: CapabilityAction, variant: "default" | "outline" = "outline") =>
    <Button size="sm" variant={variant} disabled={busy} aria-label={`${label} — ${state.label}, ${moduleLabel}`} onClick={() => onAction(action)}>{label}</Button>;
  return <li data-testid={`capability-${state.module}`} className="flex flex-wrap items-center gap-x-4 gap-y-3 py-4 first:pt-0 last:pb-0">
    <div className="min-w-0 basis-full sm:basis-52"><p className="font-medium">{moduleLabel}</p><p className="text-sm text-muted-foreground">{state.label}</p></div>
    <div className="min-w-0 flex-1 basis-48"><Badge variant={state.enabled ? "default" : "outline"}>{t(`capabilities.status.${status}`)}</Badge>
      {open && <p className="mt-1 text-xs text-muted-foreground">{t("capabilities.requested_by", { name: open.requested_by_name ?? "—", reason: open.reason })}</p>}
      {open?.status === "pending" && open.mine && <p className="mt-1 text-xs text-muted-foreground">{t("capabilities.other_person")}</p>}
      {!open && !state.enabled && last?.status === "rejected" && <p className="mt-1 text-xs text-muted-foreground">{t("capabilities.rejected_because", { reason: last.decision_comment ?? "—" })}</p>}</div>
    <div className="flex flex-wrap gap-2">
      {state.enabled && can.configure && button(t("capabilities.action.disable"), { type: "disable", state })}
      {!state.enabled && state.module_active && !open && can.request && button(t("capabilities.action.request"), { type: "request", state })}
      {open?.status === "pending" && !open.mine && can.decide && <>
        {button(t("capabilities.action.approve"), { type: "decide", state, requestId: open.id, approve: true }, "default")}
        {button(t("capabilities.action.reject"), { type: "decide", state, requestId: open.id, approve: false })}</>}
      {open?.status === "approved" && state.module_active && can.configure && button(t("capabilities.action.enable"), { type: "enable", state }, "default")}
      {open?.mine && button(t("capabilities.action.withdraw"), { type: "withdraw", state, requestId: open.id })}
    </div>
  </li>;
}

function ReasonDialog({ action, moduleLabel, pending, onClose, onSubmit }: {
  action: CapabilityAction; moduleLabel: string; pending: boolean; onClose: () => void; onSubmit: (reason: string) => void;
}) {
  const { t } = useTranslation(["settings", "common"]);
  const [reason, setReason] = useState("");
  const id = useId();
  const kind = action.type === "decide" ? (action.approve ? "approve" : "reject") : action.type;
  const optional = kind === "approve";
  return <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}><DialogContent>
    <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); if (!pending && (optional || reason.trim())) onSubmit(reason.trim()); }}>
      <DialogHeader><DialogTitle>{t(`capabilities.action.${kind}`)}</DialogTitle>
        <DialogDescription>{t(`capabilities.explain.${kind}`, { feature: action.state.label, module: moduleLabel })}</DialogDescription></DialogHeader>
      <div className="grid gap-1.5"><Label htmlFor={id}>{t(optional ? "capabilities.comment" : "capabilities.reason_required")}</Label>
        <Textarea id={id} value={reason} maxLength={500} required={!optional} onChange={(event) => setReason(event.target.value)} /></div>
      <DialogFooter><Button type="button" variant="outline" onClick={onClose}>{t("common:actions.cancel")}</Button>
        <Button type="submit" disabled={pending || (!optional && !reason.trim())}>{t(`capabilities.action.${kind}`)}</Button></DialogFooter>
    </form>
  </DialogContent></Dialog>;
}
