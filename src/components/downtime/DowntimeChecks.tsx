import { useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { downtimeStopRequest } from "@/api/downtime";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { downtimeStopsKey } from "@/hooks/use-downtime-stops";
import { showSiteTime, siteNow, type DowntimeCheck, type DowntimePointState, type DowntimeRights } from "@/lib/downtime-stops";

/** Constats de marche d'un point : en ajouter un oublié, en retirer un faux. Rien ne s'efface. */
export function DowntimeChecks({ tenant, point, rights, onClose }: { tenant: string; point: DowntimePointState; rights: DowntimeRights; onClose: () => void }) {
  const { t, i18n } = useTranslation("downtime");
  const queryClient = useQueryClient();
  const checks = useQuery({
    queryKey: [...downtimeStopsKey(tenant), "checks", point.id], retry: false,
    queryFn: () => downtimeStopRequest<{ tenant_id: string; checks: DowntimeCheck[] }>(tenant, "checks", { point_id: point.id }),
  });
  const [late, setLate] = useState(() => ({ observed: siteNow(point.timezone), reason: "" }));
  const [withdrawal, setWithdrawal] = useState<{ id: string; reason: string }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const when = (value: string | null) => showSiteTime(value, i18n.language);

  async function send(event: FormEvent<HTMLFormElement>, action: string, payload: Record<string, unknown>, done: () => void) {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setError("");
    try {
      await downtimeStopRequest(tenant, action, { ...payload, point_id: point.id });
      await queryClient.invalidateQueries({ queryKey: downtimeStopsKey(tenant) });
      done();
    } catch (refusal) {
      setError(refusal instanceof Error ? refusal.message : t("actionFailed"));
    } finally { setBusy(false); }
  }

  return <Sheet open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
    <SheetContent className="w-full sm:max-w-xl">
      <SheetHeader><SheetTitle>{t("checks.title", { code: point.code })}</SheetTitle><SheetDescription>{t("checks.help")}</SheetDescription></SheetHeader>
      <div className="mt-4 space-y-5 text-sm">
        {error && <p role="alert" className="text-destructive">{error}</p>}
        {rights.observe && <form className="space-y-3" onSubmit={(event) => void send(event, "confirm_running", late, () => setLate({ observed: siteNow(point.timezone), reason: "" }))}>
          <h3 className="font-semibold">{t("checks.late")}</h3>
          <div><Label htmlFor="dt-k-at">{t("checks.observed")}</Label>
            <Input id="dt-k-at" type="datetime-local" required value={late.observed} onChange={(event) => setLate({ ...late, observed: event.target.value })} /></div>
          <div><Label htmlFor="dt-k-why">{t("checks.reason")}</Label>
            <Input id="dt-k-why" required maxLength={500} value={late.reason} onChange={(event) => setLate({ ...late, reason: event.target.value })} /></div>
          <Button type="submit" disabled={busy}>{t("checks.add")}</Button></form>}
        <section aria-label={t("checks.list")} className="space-y-2"><h3 className="font-semibold">{t("checks.list")}</h3>
          {checks.isPending && <p role="status">{t("loading")}</p>}
          {checks.isError && <p role="alert">{checks.error.message}</p>}
          {checks.data?.checks.length === 0 && <p>{t("checks.empty")}</p>}
          <ul className="divide-y">{checks.data?.checks.map((check) => <li key={check.id} className="space-y-1 py-2">
            <p className={check.withdrawn ? "text-muted-foreground line-through" : "font-medium"}>{when(check.observed)}{check.actor && ` · ${check.actor}`}</p>
            {check.recorded !== check.observed && <p className="text-muted-foreground">{t("checks.recorded", { at: when(check.recorded) })}{check.reason && ` · ${check.reason}`}</p>}
            {check.withdrawn && <p className="text-muted-foreground">{t("checks.withdrawn", { at: when(check.withdrawn), reason: check.withdraw_reason })}{check.withdrawn_by && ` · ${check.withdrawn_by}`}</p>}
            {rights.correct && !check.withdrawn && withdrawal?.id !== check.id && <Button size="sm" variant="outline" disabled={busy}
              aria-label={t("checks.withdrawOf", { at: when(check.observed) })} onClick={() => { setError(""); setWithdrawal({ id: check.id, reason: "" }); }}>{t("checks.withdraw")}</Button>}
            {withdrawal?.id === check.id && <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => void send(event, "withdraw_check", { check_id: check.id, reason: withdrawal.reason }, () => setWithdrawal(undefined))}>
              <div className="min-w-0 flex-1"><Label htmlFor="dt-k-out">{t("checks.withdrawReason")}</Label>
                <Input id="dt-k-out" required maxLength={500} autoFocus value={withdrawal.reason} onChange={(event) => setWithdrawal({ ...withdrawal, reason: event.target.value })} /></div>
              <Button type="submit" variant="outline" disabled={busy}>{t("checks.confirmWithdraw")}</Button></form>}
          </li>)}</ul></section>
      </div>
    </SheetContent>
  </Sheet>;
}
