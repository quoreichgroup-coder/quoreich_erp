import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { confirmLeavePage, DialogError, GuardedCancel, GuardedDialog } from "@/components/maintenance/common/unsaved";
import { StatusBadge } from "@/components/StatusBadge";
import { Button } from "@/components/ui/button";
import { DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { downtimeStopsKey } from "@/hooks/use-downtime-stops";
import { clearDialogError, notifyDone, notifyRefused } from "@/lib/maintenance-feedback";
import { statusText, type ShiftStatus } from "@/lib/downtime-shifts";
import type { DowntimePointState, DowntimeStop } from "@/lib/downtime-stops";

export const FIELD = "h-10 w-full min-w-0 rounded-md border bg-background px-3 text-sm";

/** Lien dans un encadré d'alerte : le bleu n'y est pas assez contrasté. */
export const NOTE_LINK = "font-medium text-foreground underline underline-offset-4";

/** Un geste à la fois : succès annoncé avec la pièce, refus en toast et dans la fenêtre ouverte, écrans relus dans les deux cas. */
export function useDowntimeAction(tenant: string) {
  const { t } = useTranslation("downtime");
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const run = async (work: () => Promise<unknown>, done?: string, reference?: string): Promise<boolean> => {
    if (busy) return false;
    setBusy(true); clearDialogError();
    try {
      await work();
      notifyDone(done, reference && { piece: { number: reference } });
      return true;
    } catch (refusal) {
      notifyRefused(refusal instanceof Error ? refusal.message : t("actionFailed"));
      return false;
    } finally {
      // Même après un refus : le motif est souvent un changement fait ailleurs.
      await queryClient.invalidateQueries({ queryKey: downtimeStopsKey(tenant) });
      setBusy(false);
    }
  };
  return { busy, run };
}

/** Pièce en panneau, à droite de la liste. Une saisie en cours demande confirmation ; la ligne d'où l'on vient reprend le focus. */
export function DowntimeSheet({ title, description, busy, onClose, children }: { title: string; description: ReactNode; busy: boolean; onClose: () => void; children: ReactNode }) {
  const [opener] = useState(() => document.activeElement);
  const asking = useRef(false);
  useEffect(() => { clearDialogError(); return clearDialogError; }, []);
  const close = async () => {
    if (busy || asking.current) return;
    asking.current = true;
    const leave = await confirmLeavePage();
    asking.current = false;
    if (leave) onClose();
  };
  return <Sheet open onOpenChange={(open) => { if (!open) void close(); }}>
    <SheetContent className="w-full space-y-4 sm:max-w-3xl" onCloseAutoFocus={(event) => {
      event.preventDefault();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    }}>
      <SheetHeader className="pr-8 text-left"><SheetTitle>{title}</SheetTitle><SheetDescription asChild><div>{description}</div></SheetDescription></SheetHeader>
      <DialogError />
      {children}
    </SheetContent>
  </Sheet>;
}

/** Décision courte : un motif, puis le geste nommé sur le bouton. */
export function DowntimeReason({ title, help, optional = false, busy, onClose, onSend, children }: {
  title: string; help?: string; optional?: boolean; busy: boolean; onClose: () => void; onSend: (reason: string) => void; children?: ReactNode;
}) {
  const { t } = useTranslation("downtime");
  const [reason, setReason] = useState("");
  const send = (event: FormEvent<HTMLFormElement>) => { event.preventDefault(); onSend(reason); };
  return <GuardedDialog busy={busy} onClose={onClose}><DialogContent aria-describedby={help ? undefined : ""}>
    <DialogHeader><DialogTitle>{title}</DialogTitle>{help && <DialogDescription>{help}</DialogDescription>}</DialogHeader>
    <form className="space-y-3" onSubmit={send}>{children}<Label htmlFor="dt-reason">{t(optional ? "shifts.remark" : "stops.reason")}</Label>
      <Textarea id="dt-reason" rows={2} required={!optional} maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} />
      <DialogError />
      <DialogFooter className="gap-2"><GuardedCancel>{t("back")}</GuardedCancel><Button type="submit" disabled={busy}>{title}</Button></DialogFooter></form>
  </DialogContent></GuardedDialog>;
}

/** Situations d'une liste : un clic filtre, le nombre dit ce qui attend. */
export function Situations<K extends string>({ value, options, onPick }: { value: K; options: { key: K; label: string; count?: number }[]; onPick: (key: K) => void }) {
  const { t } = useTranslation("downtime");
  return <div role="group" aria-label={t("list.situation")} className="flex flex-wrap gap-1" data-testid="dt-situations">
    {options.map((one) => <Button key={one.key} type="button" size="sm" className="max-md:min-h-11" variant={value === one.key ? "default" : "outline"} aria-pressed={value === one.key}
      onClick={() => onPick(one.key)}>{one.label}{one.count !== undefined && ` (${one.count})`}</Button>)}</div>;
}

/** Le filtre a changé : les lignes d'avant restent lisibles mais ne s'ouvrent plus, sinon on agit sur la pièce d'un autre filtre. */
export function Refreshing({ stale, children }: { stale: boolean; children: ReactNode }) {
  return <div inert={stale} aria-busy={stale} className={stale ? "space-y-4 opacity-60" : "space-y-4"}>{children}</div>;
}

/** Une liste bornée par la base le dit : le tri et les filtres des colonnes ne voient que les lignes chargées. */
export function Truncated({ shown, total }: { shown: number; total: number }) {
  const { t } = useTranslation("downtime");
  return total > shown ? <p role="status" className="text-sm text-muted-foreground">{t("list.truncated", { shown, total })}</p> : null;
}

const STOP_TONE = { OPEN: "error", CLOSED: "success", CANCELLED: "Draft" } as const;
const POINT_TONE = { RUNNING: "success", STOPPED: "error", UNKNOWN: "warning" } as const;
const SHIFT_TONE = { OPEN: "Draft", SUBMITTED: "info", RETURNED: "error", APPROVED: "success" } as const;
const OFFICIAL_TONE = { PUBLISHED: "success", TO_REVISE: "warning", WITHDRAWN: "Draft" } as const;
export function OfficialStatus({ status }: { status: keyof typeof OFFICIAL_TONE }) {
  const { t } = useTranslation("downtime");
  return <StatusBadge status={OFFICIAL_TONE[status]} label={t(`official.statuses.${status}`)} />;
}
export function StopStatus({ status }: { status: DowntimeStop["status"] }) {
  const { t } = useTranslation("downtime");
  return <StatusBadge status={STOP_TONE[status]} label={t(`stops.statuses.${status}`)} />;
}
export function PointStatus({ state }: { state: DowntimePointState["state"] }) {
  const { t } = useTranslation("downtime");
  return <StatusBadge status={POINT_TONE[state]} label={t(`states.${state}`)} />;
}
export function ShiftStatusBadge({ row }: { row: { status: ShiftStatus; ended: boolean } }) {
  const { t } = useTranslation("downtime");
  return <StatusBadge status={row.status === "OPEN" && row.ended ? "warning" : SHIFT_TONE[row.status]} label={statusText(row, t)} />;
}
