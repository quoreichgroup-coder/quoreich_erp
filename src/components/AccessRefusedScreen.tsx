import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { AuthShell } from "@/components/AuthShell";
import { SsoAgain } from "@/components/SsoResume";
import { ReconnectForm } from "@/components/ReconnectForm";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { useAuth } from "@/contexts/AuthContext";
import type { AccessRefusal } from "@/lib/mfa";

/** Session refusée par le serveur avant toute page : membre désactivé, session fermée depuis un autre appareil, inactivité. */
export function AccessRefusedScreen({ reason }: { reason: AccessRefusal }) {
  const { t } = useTranslation(["security", "common"]);
  const { signOut } = useAuth();
  const queryClient = useQueryClient();
  const leave = () => void signOut("local");
  return <AuthShell><Card>
    <CardHeader className="p-6 sm:p-8"><h1 className="text-2xl font-semibold">{t(reason === "idle" ? "lock.title" : `refused.${reason}`)}</h1>
      <CardDescription>{t(reason === "idle" ? "lock.reopened" : `refused.${reason}_help`)}</CardDescription></CardHeader>
    <CardContent className="grid gap-3 px-6 pb-6 sm:px-8 sm:pb-8">
      {reason === "idle" && <ReconnectForm onDone={() => void queryClient.resetQueries()} />}
      {(reason === "sso_expired" || reason === "sso_required") && <SsoAgain />}
      {reason === "closed" ? <Button className="min-h-12" onClick={leave}>{t("common:workspace.reconnect")}</Button>
        : <Button variant="ghost" className="min-h-11" onClick={leave}>{t(reason === "idle" ? "lock.leave" : "common:workspace.signOut")}</Button>}
    </CardContent>
  </Card></AuthShell>;
}
