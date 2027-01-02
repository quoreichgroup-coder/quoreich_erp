import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { AccessRefusedScreen } from "@/components/AccessRefusedScreen";
import { AuthShell } from "@/components/AuthShell";
import { IdleGuard } from "@/components/IdleGuard";
import { MfaChallenge } from "@/components/MfaChallenge";
import { MfaEnroll } from "@/components/MfaEnroll";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { useAuth } from "@/contexts/AuthContext";
import { mfaStatus, type MfaStatus } from "@/lib/mfa";

/** Session refusée (V702), sinon après le mot de passe : code demandé, ou application à enregistrer quand la société l'exige. Rien d'autre n'est ouvert. */
export default function MfaScreen({ status, resetting, idle, onDone }: { status: MfaStatus; resetting?: boolean; idle?: number; onDone?: () => void }) {
  const { t } = useTranslation(["security", "common"]);
  const { user, signOut } = useAuth();
  const queryClient = useQueryClient();
  // Ce qui a été lu avant le code est vide : tout est relu, à commencer par la société.
  const done = onDone ?? (() => void queryClient.resetQueries());
  const challenge = status.enrolled && status.factor_id;
  // À côté d'une page ouverte : surveiller l'inactivité. Même fichier chargé à la demande, pour ne pas alourdir le premier écran.
  if (idle) return <IdleGuard minutes={idle} />;
  if (status.refusal) return <AccessRefusedScreen reason={status.refusal} />;
  return <AuthShell><Card>
    <CardHeader className="p-6 sm:p-8"><h1 className="text-2xl font-semibold">{t(challenge ? "challenge.title" : "enroll.title")}</h1>
      <CardDescription>{t(challenge ? "challenge.description" : "enroll.description")}</CardDescription></CardHeader>
    <CardContent className="grid gap-3 px-6 pb-6 sm:px-8 sm:pb-8">
      {challenge ? <MfaChallenge factorId={challenge} resetting={resetting} passkeyOf={!resetting && status.passkeys ? user?.id : undefined} onDone={done} /> : <MfaEnroll onDone={done} />}
      <Button type="button" variant="ghost" className="min-h-11" onClick={() => void signOut("local")}>{t("common:workspace.signOut")}</Button>
    </CardContent>
  </Card></AuthShell>;
}

/** Avant un changement de mot de passe imposé : le code d'abord, si le compte a une application. */
export function MfaFirst({ resetting, children }: { resetting?: boolean; children: ReactNode }) {
  const { t } = useTranslation(["auth", "common"]);
  const { user } = useAuth();
  const query = useQuery({ queryKey: ["mfa-status", user?.id], queryFn: mfaStatus, retry: false, staleTime: 0 });
  if (query.isPending) return <AuthShell><p role="status" className="text-center text-sm text-muted-foreground">{t("wait")}</p></AuthShell>;
  if (query.data?.enrolled && query.data.blocked) return <MfaScreen status={query.data} resetting={resetting} onDone={() => void query.refetch()} />;
  return <>{children}</>;
}
