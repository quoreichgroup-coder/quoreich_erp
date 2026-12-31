import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ShieldAlert, ShieldCheck } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { MfaChallenge } from "@/components/MfaChallenge";
import { MfaEnroll } from "@/components/MfaEnroll";
import { RecoveryCodes } from "@/components/RecoveryCodes";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { appConfirm } from "@/lib/app-dialogs";
import { mfaStatus, newRecoveryCodes, removeMfa } from "@/lib/mfa";

/** Double authentification de son propre compte, dans « Sécurité du compte ». */
export function MfaSection() {
  const { t } = useTranslation(["security", "auth", "common"]);
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: ["mfa-status", "account"], queryFn: mfaStatus, retry: false });
  const [enrolling, setEnrolling] = useState(false);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [after, setAfter] = useState<(() => Promise<void>) | null>(null);
  const status = query.data;

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    try { await action(); } catch { toast.error(t("auth:errors.unknown")); } finally { setBusy(false); }
  };
  /** Une session laissée ouverte ne suffit pas : le serveur exige un code donné à l'instant. */
  const prove = async (action: () => Promise<void>) => {
    const { data } = await query.refetch();
    if (data?.fresh) await run(action); else setAfter(() => action);
  };
  const renew = async () => {
    if (await appConfirm(t("account.renew_confirm"))) await prove(async () => setCodes(await newRecoveryCodes()));
  };
  const remove = async (replace: boolean) => {
    if (!await appConfirm(t(replace ? "account.replace_confirm" : "account.remove_confirm"))) return;
    await prove(async () => {
      await removeMfa();
      await supabase.auth.refreshSession();
      // Exigée par la société : ProtectedRoute redemande aussitôt une application.
      if (status?.required) await queryClient.resetQueries();
      else { await query.refetch(); setEnrolling(replace); if (!replace) toast.success(t("account.removed")); }
    });
  };

  if (query.isPending) return null;
  if (!status) return <p role="alert" className="text-sm">{t("auth:errors.unknown")} <Button variant="link" onClick={() => void query.refetch()}>{t("common:actions.retry")}</Button></p>;
  if (!status.enabled) return null;
  const Icon = status.enrolled ? ShieldCheck : ShieldAlert;
  return <Card className="max-w-lg"><CardHeader className="p-6">
    <h2 className="flex items-center gap-2 text-lg font-semibold"><Icon aria-hidden="true" className={status.enrolled ? "size-5 text-success" : "size-5 text-warning"} />{t("account.title")}</h2>
    <CardDescription>{t(status.enrolled ? "account.on" : "account.off")}</CardDescription>
  </CardHeader><CardContent className="grid gap-4 px-6 pb-6">
    {codes ? <RecoveryCodes codes={codes} onDone={() => { setCodes(null); void query.refetch(); }} />
      : after && status.factor_id ? <><p className="text-sm">{t("account.confirm_first")}</p><MfaChallenge factorId={status.factor_id} onDone={() => { setAfter(null); void run(after); }} />
        <Button variant="ghost" className="min-h-11" onClick={() => setAfter(null)}>{t("common:actions.cancel")}</Button></>
      : enrolling ? <MfaEnroll onDone={() => { setEnrolling(false); toast.success(t("account.enabled")); void query.refetch(); }} />
        : status.enrolled ? <>
          <p className={status.codes_left < 3 ? "text-sm font-medium text-destructive" : "text-sm"}>{t("account.codes_left", { count: status.codes_left })}</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" className="min-h-11" disabled={busy} onClick={() => void renew()}>{t("account.renew")}</Button>
            <Button variant="outline" className="min-h-11" disabled={busy} onClick={() => void remove(true)}>{t("account.replace")}</Button>
            {!status.required && <Button variant="outline" className="min-h-11" disabled={busy} onClick={() => void remove(false)}>{t("account.remove")}</Button>}
          </div>
          {status.required && <p className="text-xs text-muted-foreground">{t("account.required")}</p>}
        </> : <Button className="min-h-11 justify-self-start" onClick={() => setEnrolling(true)}>{t("account.enable")}</Button>}
  </CardContent></Card>;
}
