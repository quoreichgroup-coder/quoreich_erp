import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { MonitorSmartphone } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { appConfirm } from "@/lib/app-dialogs";
import { deviceName } from "@/lib/device";
import { formatDateTime } from "@/lib/locale-format";
import { closeSessions, ownSessions } from "@/lib/mfa";

/** Appareils connectés à son propre compte ; chacun se déconnecte à distance. */
export function DevicesSection() {
  const { t } = useTranslation(["security", "auth", "common"]);
  const query = useQuery({ queryKey: ["account-sessions"], queryFn: ownSessions, retry: false });
  const [busy, setBusy] = useState(false);
  const close = async (id: string | null, question: string) => {
    if (!await appConfirm(question)) return;
    setBusy(true);
    try { await closeSessions(id); toast.success(t("devices.closed")); } catch { toast.error(t("auth:errors.unknown")); }
    await query.refetch();
    setBusy(false);
  };
  if (query.isPending) return null;
  const rows = query.data;
  return <Card className="max-w-lg"><CardHeader className="p-6">
    <h2 className="flex items-center gap-2 text-lg font-semibold"><MonitorSmartphone aria-hidden="true" className="size-5" />{t("devices.title")}</h2>
    <CardDescription>{t("devices.description")}</CardDescription>
  </CardHeader><CardContent className="grid gap-4 px-6 pb-6">
    {!rows ? <p role="alert" className="text-sm">{t("auth:errors.unknown")} <Button variant="link" onClick={() => void query.refetch()}>{t("common:actions.retry")}</Button></p> : <>
      <ul className="grid gap-3" aria-label={t("devices.title")}>{rows.map(s => {
        const name = deviceName(s.user_agent) ?? t("devices.unknown");
        return <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 rounded-md border p-3">
          <div className="min-w-0 text-sm"><p className="font-medium">{name} {s.current && <Badge className="ml-1">{t("devices.current")}</Badge>}</p>
            <p className="break-words text-xs text-muted-foreground">{t("devices.last", { date: formatDateTime(s.last_at) })}{s.ip && ` · ${s.ip}`}</p></div>
          {!s.current && <Button variant="outline" size="sm" className="min-h-11" disabled={busy} aria-label={t("devices.close_for", { name })}
            onClick={() => void close(s.id, t("devices.close_confirm", { name }))}>{t("devices.close")}</Button>}
        </li>;
      })}</ul>
      {rows.length > 1 && <Button variant="outline" className="min-h-11 justify-self-start" disabled={busy} onClick={() => void close(null, t("devices.close_all_confirm"))}>{t("devices.close_all")}</Button>}
    </>}
  </CardContent></Card>;
}
