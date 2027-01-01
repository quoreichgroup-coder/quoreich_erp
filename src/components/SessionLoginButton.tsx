import { useState } from "react";
import { Loader2, Monitor } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { authErrorMessage } from "@/lib/auth-errors";
import { computerKind, sameAddress, signInWithComputer } from "@/lib/session-login";

/** Première des deux façons d'entrer : la session déjà ouverte sur l'ordinateur. Le formulaire du compte QERP suit. */
export function SessionLoginButton({ onError }: { onError: (message: string | null) => void }) {
  const { t } = useTranslation("auth");
  const [busy, setBusy] = useState(false);
  const kind = computerKind();
  if (!kind || !sameAddress()) return null;
  const enter = async () => {
    setBusy(true);
    onError(null);
    try {
      const { error } = await signInWithComputer();
      if (error) onError(authErrorMessage(error));
    } catch { onError(t("service_unreachable")); }
    finally { setBusy(false); }
  };
  return <div className="grid gap-4">
    <Button type="button" disabled={busy} aria-busy={busy} className="h-auto min-h-12 w-full whitespace-normal py-3" onClick={() => void enter()}>
      {busy ? <Loader2 aria-hidden="true" className="animate-spin" /> : <Monitor aria-hidden="true" />}{busy ? t("wait") : t(`session.${kind}`)}</Button>
    <p className="flex items-center gap-3 text-sm text-muted-foreground before:h-px before:flex-1 before:bg-border after:h-px after:flex-1 after:bg-border">{t("session.or")}</p>
  </div>;
}
