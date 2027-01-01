import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { authErrorMessage } from "@/lib/auth-errors";

/** Connexion refusée parce que l'adresse n'est pas confirmée : redemander le lien. */
export function ResendConfirmation({ email }: { email: string }) {
  const { t } = useTranslation("auth");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  async function resend() {
    setBusy(true);
    try {
      const { error } = await supabase.auth.resend({ type: "signup", email, options: { emailRedirectTo: window.location.origin } });
      setMessage(error ? authErrorMessage(error) : t("link.resent"));
    } catch { setMessage(t("service_unreachable")); }
    finally { setBusy(false); }
  }
  return message ? <p role="status" className="rounded-md border border-border bg-muted p-3 text-sm leading-relaxed">{message}</p>
    : <Button type="button" variant="outline" disabled={busy} className="h-auto min-h-11 whitespace-normal py-2" onClick={() => void resend()}>{t(busy ? "wait" : "link.resend")}</Button>;
}
