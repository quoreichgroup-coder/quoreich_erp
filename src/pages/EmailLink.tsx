import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router-dom";
import { isApiEnabled } from "@/api/client";
import { supabase } from "@/integrations/supabase/client";
import { AuthShell } from "@/components/AuthShell";
import { PasswordInput } from "@/components/PasswordInput";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { authErrorMessage } from "@/lib/auth-errors";

type LinkType = "recovery" | "signup";

/**
 * Arrivée par un lien reçu par courriel. Le lien n'est utilisé qu'au clic : les antivirus de messagerie ouvrent les liens à l'avance,
 * ce qui consommerait un lien à usage unique avant son destinataire. Le jeton est dans le fragment, envoyé à aucun serveur.
 */
export default function EmailLink() {
  const { t } = useTranslation(["auth", "common"]);
  const navigate = useNavigate();
  const [link] = useState(() => {
    const fragment = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    const type = fragment.get("type");
    const token = fragment.get("token_hash");
    return token && (type === "recovery" || type === "signup") ? { type: type as LinkType, token } : null;
  });
  const [state, setState] = useState<"ready" | "busy" | "confirmed" | "expired">(link ? "ready" : "expired");
  // Sur site, confirmer demande aussi le mot de passe choisi : le lien pourrait être celui d'un compte préparé par quelqu'un d'autre.
  const askPassword = link?.type === "signup" && isApiEnabled();
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function use(event: FormEvent) {
    event.preventDefault();
    if (!link || state === "busy") return;
    setState("busy");
    setError(null);
    try {
      const { data, error: refused } = await supabase.auth.verifyOtp({ token_hash: link.token, type: link.type, ...(askPassword ? { password } : {}) });
      if (refused?.code === "invalid_credentials") { setError(t("link.wrong_password")); return setState("ready"); }
      if (refused && refused.code !== "otp_expired") { setError(authErrorMessage(refused)); return setState("ready"); }
      // Le jeton a servi, ou ne servira plus : il ne reste pas dans l'adresse.
      window.history.replaceState(window.history.state, "", window.location.pathname);
      if (refused) return setState("expired");
      if (link.type === "recovery") return navigate("/reset-password", { replace: true });
      if (data.session) return navigate("/", { replace: true });
      setState("confirmed");
    } catch { setError(t("service_unreachable")); setState("ready"); }
  }

  const copy = state === "confirmed" ? "confirmed" : state === "expired" ? "expired" : link!.type;
  return <AuthShell><Card>
    <CardHeader className="p-6 sm:p-8"><h1 className="text-2xl font-semibold">{t(`link.${copy}_title`)}</h1><CardDescription>{t(`link.${copy}_text`)}</CardDescription></CardHeader>
    <CardContent className="grid gap-3 px-6 pb-6 sm:px-8 sm:pb-8">
      {error && <Alert variant="destructive" className="bg-destructive text-destructive-foreground"><AlertDescription>{error}</AlertDescription></Alert>}
      {(state === "ready" || state === "busy") && <form onSubmit={e => void use(e)} aria-label={t(`link.${copy}_title`)}>
        <fieldset disabled={state === "busy"} className="grid min-w-0 gap-4">
          <legend className="sr-only">{t(`link.${copy}_title`)}</legend>
          {askPassword && <div className="grid gap-2"><Label htmlFor="link-password">{t("link.password")}</Label>
            <PasswordInput id="link-password" name="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} required /></div>}
          <Button type="submit" className="h-auto min-h-12 w-full whitespace-normal py-3">{t(state === "busy" ? "wait" : `link.${copy}_action`)}</Button>
        </fieldset></form>}
      {state === "expired" && <Button asChild className="h-auto min-h-12 w-full whitespace-normal py-3"><Link to="/login?mode=forgot">{t("common:password.request_new_link")}</Link></Button>}
      <Button asChild variant={state === "confirmed" ? "default" : "outline"} className="h-auto min-h-12 w-full whitespace-normal py-3"><Link to="/login">{t(state === "confirmed" ? "login.action" : "common:password.back_to_sign_in")}</Link></Button>
    </CardContent>
  </Card></AuthShell>;
}
