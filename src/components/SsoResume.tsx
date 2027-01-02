import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useLocation } from "react-router-dom";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/contexts/AuthContext";
import { sessionId } from "@/lib/idle";
import { signInWithCompany, ssoErrorMessage } from "@/lib/sso";
import type { OwnProfile } from "@/lib/profile-query";

/** Fournisseur du compte connecté, déjà lu par la garde des pages : un écran verrouillé ne lit plus rien. */
export function useOwnSso() {
  const { user } = useAuth();
  return useQueryClient().getQueryData<OwnProfile | null>(["profile", user?.id])?.mfa?.sso ?? null;
}

/** Le compte connecté a une clé d'accès, d'après la même lecture. */
export function useOwnPasskeys() {
  const { user } = useAuth();
  return Boolean(useQueryClient().getQueryData<OwnProfile | null>(["profile", user?.id])?.mfa?.passkeys);
}

/** Écran verrouillé : le fournisseur s'ouvre dans une petite fenêtre, la page garde la saisie en cours et se rouvre avec la nouvelle session. */
export function SsoResume({ onDone, secondary }: { onDone?: () => void; secondary?: boolean }) {
  const { t } = useTranslation("security");
  const sso = useOwnSso();
  const { session } = useAuth();
  const sid = sessionId(session?.access_token);
  const first = useRef(sid);
  const [blocked, setBlocked] = useState(false);
  useEffect(() => { if (sid && first.current !== sid) { first.current = sid; onDone?.(); } }, [sid, onDone]);
  if (!sso) return null;
  const open = () => setBlocked(!window.open(`/sso?reprise=${encodeURIComponent(sso.code)}`, "qerp-sso", "popup,width=520,height=720"));
  return <div className="grid gap-3">
    {blocked && <p role="alert" className="text-sm">{t("sso.popup_blocked")}</p>}
    <Button type="button" variant={secondary ? "outline" : "default"} className="h-auto min-h-12 w-full whitespace-normal py-3" onClick={open}>{t("sso.with", { label: sso.label })}</Button>
  </div>;
}

/** Session refusée avant toute page : rien à garder, le fournisseur s'ouvre ici même. */
export function SsoAgain() {
  const { t } = useTranslation("security");
  const sso = useOwnSso();
  const { pathname, search } = useLocation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!sso) return null;
  const go = async () => {
    setBusy(true);
    setError(null);
    try { await signInWithCompany(sso.code, `${pathname}${search}`); }
    catch (e) { setError(ssoErrorMessage(e)); setBusy(false); }
  };
  return <>
    {error && <Alert variant="destructive" className="bg-destructive text-destructive-foreground"><AlertDescription>{error}</AlertDescription></Alert>}
    <Button type="button" disabled={busy} aria-busy={busy} className="h-auto min-h-12 whitespace-normal py-3" onClick={() => void go()}>{t("sso.with", { label: sso.label })}</Button>
  </>;
}
