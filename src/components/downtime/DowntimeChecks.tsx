import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { downtimeStopRequest } from "@/api/downtime";
import { DowntimeReason, DowntimeSheet, useDowntimeAction } from "@/components/downtime/common";
import { UnsavedZone, useUnsavedZone } from "@/components/maintenance/common/unsaved";
import { LoadError } from "@/components/maintenance/MaintenanceCommon";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { downtimeStopsKey } from "@/hooks/use-downtime-stops";
import { showSiteTime, siteNow, type DowntimeCheck, type DowntimePointState, type DowntimeRights } from "@/lib/downtime-stops";

type Late = { observed: string; reason: string };

/** Constats de marche d'un point : en ajouter un oublié, en retirer un faux. Rien ne s'efface. */
export function DowntimeChecks({ tenant, point, rights, onClose }: { tenant: string; point: DowntimePointState; rights: DowntimeRights; onClose: () => void }) {
  const { t } = useTranslation("downtime");
  const { busy, run } = useDowntimeAction(tenant);
  const [withdrawn, setWithdrawn] = useState<string>();
  const checks = useQuery({
    queryKey: [...downtimeStopsKey(tenant), "checks", point.id], retry: false,
    queryFn: () => downtimeStopRequest<{ tenant_id: string; checks: DowntimeCheck[] }>(tenant, "checks", { point_id: point.id }),
  });
  const send = (action: "confirm_running" | "withdraw_check", payload: Record<string, unknown>) =>
    run(() => downtimeStopRequest(tenant, action, { ...payload, point_id: point.id }), t(`done.${action}`), point.code);

  return <DowntimeSheet title={t("checks.title", { code: point.code })} description={t("checks.help")} busy={busy} onClose={onClose}>
    <div className="space-y-5 text-sm">
      {rights.observe && <UnsavedZone version={0}><LateCheck timezone={point.timezone} busy={busy} onSend={(late) => send("confirm_running", late)} /></UnsavedZone>}
      <section aria-label={t("checks.list")} className="space-y-2"><h3 className="font-semibold">{t("checks.list")}</h3>
        {checks.isPending && <p role="status">{t("loading")}</p>}
        <LoadError query={checks} />
        {checks.data?.checks.length === 0 && <p>{t("checks.empty")}</p>}
        <ul className="divide-y">{checks.data?.checks.map((check) => <li key={check.id} className="space-y-1 py-2">
          <p className={check.withdrawn ? "text-muted-foreground line-through" : "font-medium"}>{showSiteTime(check.observed)}{check.actor && ` · ${check.actor}`}</p>
          {check.recorded !== check.observed && <p className="text-muted-foreground">{t("checks.recorded", { at: showSiteTime(check.recorded) })}{check.reason && ` · ${check.reason}`}</p>}
          {check.withdrawn && <p className="text-muted-foreground">{t("checks.withdrawn", { at: showSiteTime(check.withdrawn), reason: check.withdraw_reason })}{check.withdrawn_by && ` · ${check.withdrawn_by}`}</p>}
          {rights.correct && !check.withdrawn && <Button size="sm" variant="outline" disabled={busy} aria-label={t("checks.withdrawOf", { at: showSiteTime(check.observed) })}
            onClick={() => setWithdrawn(check.id)}>{t("checks.withdraw")}</Button>}
        </li>)}</ul></section>
    </div>
    {withdrawn && <DowntimeReason title={t("checks.confirmWithdraw")} help={t("checks.withdrawHelp")} busy={busy} onClose={() => setWithdrawn(undefined)}
      onSend={async (reason) => { if (await send("withdraw_check", { check_id: withdrawn, reason })) setWithdrawn(undefined); }} />}
  </DowntimeSheet>;
}

function LateCheck({ timezone, busy, onSend }: { timezone: string; busy: boolean; onSend: (late: Late) => Promise<boolean> }) {
  const { t } = useTranslation("downtime");
  const { saved } = useUnsavedZone();
  const blank = (): Late => ({ observed: siteNow(timezone), reason: "" });
  const [late, setLate] = useState(blank);
  return <form className="space-y-3" onSubmit={async (event) => { event.preventDefault(); if (await onSend(late)) { setLate(blank()); saved(); } }}>
    <h3 className="font-semibold">{t("checks.late")}</h3>
    <div><Label htmlFor="dt-k-at">{t("checks.observed")}</Label>
      <Input id="dt-k-at" type="datetime-local" required value={late.observed} onChange={(event) => setLate({ ...late, observed: event.target.value })} /></div>
    <div><Label htmlFor="dt-k-why">{t("checks.reason")}</Label>
      <Input id="dt-k-why" required maxLength={500} value={late.reason} onChange={(event) => setLate({ ...late, reason: event.target.value })} /></div>
    <Button type="submit" disabled={busy}>{t("checks.add")}</Button></form>;
}
