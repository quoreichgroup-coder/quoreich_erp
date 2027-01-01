import { useCallback, useEffect, useRef, useState } from "react";
import * as Lock from "@radix-ui/react-alert-dialog";
import { onlineManager, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { moduleRpc } from "@/api/rpc";
import { ReconnectForm } from "@/components/ReconnectForm";
import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/contexts/AuthContext";
import { expireActivity, idlePhase, readActivity, sessionId, TOUCH_MS, writeActivity, type IdlePhase } from "@/lib/idle";

const EVENTS = ["pointerdown", "keydown", "wheel", "touchmove"] as const;

/**
 * Inactivité : avertit une minute avant, puis verrouille l'écran. La page reste en place dessous, masquée, avec la saisie en cours ;
 * ses lectures attendent la reconnexion. Le serveur refuse la session au même délai (V702).
 */
export function IdleGuard({ minutes }: { minutes: number }) {
  const { t } = useTranslation(["security", "common"]);
  const { session, signOut } = useAuth();
  const queryClient = useQueryClient();
  const sid = sessionId(session?.access_token);
  const phaseNow = useCallback((): IdlePhase => {
    const last = readActivity();
    return last && last.sid === sid ? idlePhase(last.at, minutes) : "active";
  }, [sid, minutes]);
  const [phase, setPhase] = useState<IdlePhase>(phaseNow);
  const [left, setLeft] = useState(60);
  const current = useRef(phase);
  const touched = useRef(0);

  const touch = useCallback(async () => {
    if (Date.now() - touched.current < TOUCH_MS) return;
    touched.current = Date.now();
    const { data } = await moduleRpc("identity/mfa", "session_touch");
    // Refusée par le serveur (membre désactivé, session fermée ailleurs) : la garde des pages relit l'état et l'explique.
    // Délai du fournisseur de l'entreprise passé (V780) : la page se verrouille sans perdre la saisie.
    if (data === "sso_expired" && sid) expireActivity(sid);
    else if (typeof data === "string") await queryClient.invalidateQueries({ queryKey: ["profile"] });
  }, [queryClient, sid]);

  const check = useCallback(() => {
    const next = phaseNow();
    const last = readActivity();
    if (next === "warning" && last) setLeft(Math.max(1, Math.ceil((last.at + minutes * 60_000 - Date.now()) / 1000)));
    if (next === current.current) return;
    // Verrouillée, la page ne lit plus rien : une réponse vide du serveur effacerait ce qu'elle affiche.
    if (next === "locked") onlineManager.setOnline(false);
    else if (current.current === "locked") { onlineManager.setOnline(true); void queryClient.invalidateQueries(); }
    current.current = next;
    setPhase(next);
  }, [minutes, phaseNow, queryClient]);

  // Nouvelle session (connexion, reprise ici ou dans un autre onglet) : le compte repart de zéro.
  useEffect(() => {
    if (!sid) return;
    if (readActivity()?.sid !== sid) writeActivity(sid);
    if (phaseNow() !== "locked") { touched.current = 0; void touch(); }
    else if (current.current === "locked") onlineManager.setOnline(false);
    check();
  }, [sid, check, phaseNow, touch]);

  useEffect(() => {
    let written = 0;
    const active = () => {
      if (!sid || current.current !== "active" || phaseNow() !== "active" || Date.now() - written < 1000) return;
      written = Date.now();
      writeActivity(sid);
      void touch();
    };
    // Au réveil d'un ordinateur, le contrôle passe avant toute relecture de la page.
    const wake = () => check();
    for (const e of EVENTS) window.addEventListener(e, active, { capture: true, passive: true });
    window.addEventListener("visibilitychange", wake, true);
    window.addEventListener("focus", wake, true);
    const timer = window.setInterval(check, 1000);
    return () => {
      for (const e of EVENTS) window.removeEventListener(e, active, true);
      window.removeEventListener("visibilitychange", wake, true);
      window.removeEventListener("focus", wake, true);
      window.clearInterval(timer);
    };
  }, [sid, check, phaseNow, touch]);

  useEffect(() => () => { if (current.current === "locked") onlineManager.setOnline(true); }, []);

  const stay = () => { if (sid) writeActivity(sid); touched.current = 0; void touch(); check(); };
  const leave = () => { onlineManager.setOnline(true); void signOut("local"); };

  return <>
    <AlertDialog open={phase === "warning"}>
      <AlertDialogContent>
        <AlertDialogHeader><AlertDialogTitle>{t("idle.title")}</AlertDialogTitle>
          <AlertDialogDescription>{t("idle.description")}</AlertDialogDescription></AlertDialogHeader>
        <p aria-hidden="true" className="text-center font-mono text-2xl">{t("idle.seconds", { count: left })}</p>
        <AlertDialogFooter>
          <Button variant="outline" className="min-h-11" onClick={leave}>{t("common:workspace.signOut")}</Button>
          <Button className="min-h-11" autoFocus onClick={stay}>{t("idle.stay")}</Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
    <Lock.Root open={phase === "locked"}>
      <Lock.Portal>
        {/* Opaque : rien de la page ne se lit derrière. */}
        <Lock.Overlay className="fixed inset-0 z-[200] bg-background" />
        <Lock.Content className="fixed inset-0 z-[201] overflow-y-auto p-4" onEscapeKeyDown={e => e.preventDefault()}>
          <div className="mx-auto mt-[12vh] grid w-full max-w-md gap-4 rounded-lg border bg-card p-6 sm:p-8">
            <Lock.Title className="text-2xl font-semibold">{t("lock.title")}</Lock.Title>
            <Lock.Description className="text-sm text-muted-foreground">{t("lock.description")}</Lock.Description>
            <ReconnectForm />
            <Button variant="ghost" className="min-h-11" onClick={leave}>{t("lock.leave")}</Button>
          </div>
        </Lock.Content>
      </Lock.Portal>
    </Lock.Root>
  </>;
}
