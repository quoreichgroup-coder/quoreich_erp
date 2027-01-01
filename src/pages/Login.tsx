import { Suspense, lazy, useEffect, useRef, useState } from "react";
import { Navigate, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { ArrowRight, Loader2 } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { AuthShell } from "@/components/AuthShell";
import { PasswordInput } from "@/components/PasswordInput";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Card, CardHeader, CardContent, CardDescription, CardFooter } from "@/components/ui/card";
import { useTranslation } from "react-i18next";
import { useAuthSettings } from "@/hooks/use-auth-settings";
import { clearLinkError, linkError } from "@/lib/auth-link";
import { setPendingInvitation } from "@/lib/pending-invitation";

// Règle et liste de mots courants : utiles à l'inscription seulement, hors du premier chargement.
const explain = async (error: unknown, minLength?: number) => (await import("@/lib/auth-errors")).authErrorMessage(error, minLength);
const ResendConfirmation = lazy(() => import("@/components/ResendConfirmation").then(m => ({ default: m.ResendConfirmation })));
const SessionLoginButton = lazy(() => import("@/components/SessionLoginButton").then(m => ({ default: m.SessionLoginButton })));
const PasswordHint = lazy(() => import("@/components/PasswordHint").then(m => ({ default: m.PasswordHint })));

type AuthMode = "login" | "signup" | "forgot";

export default function Login() {
  const navigate = useNavigate();
  const { user, recovery, signIn, signUp, resetPassword } = useAuth();
  const settings = useAuthSettings();
  const [params] = useSearchParams();
  // Page demandée avant la connexion, transmise par ProtectedRoute : une adresse interne seulement.
  const requested = (useLocation().state as { from?: unknown } | null)?.from;
  const destination = typeof requested === "string" && /^\/(?![/\\])/.test(requested) ? requested : "/";
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [invitation, setInvitation] = useState("");
  const [failures, setFailures] = useState(0);
  const [loading, setLoading] = useState(false);
  const [mode, setMode] = useState<AuthMode>(params.get("mode") === "forgot" ? "forgot" : "login");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [unconfirmed, setUnconfirmed] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const { t } = useTranslation("auth");
  const [expiredLink, setExpiredLink] = useState(() => linkError() !== null);
  useEffect(clearLinkError, []);
  // Annuaire de l'entreprise : un nom d'utilisateur convient aussi.
  const byName = mode === "login" && Boolean(settings.directory);
  const recoveryByAdmin = mode === "forgot" && !settings.emailRecovery;
  const copy = {
    title: t(`${mode}.title`), description: recoveryByAdmin ? t("forgot.by_admin") : t(`${mode}.description`), action: t(`${mode}.action`),
  };

  function changeMode(next: AuthMode) {
    setMode(next);
    setPassword("");
    setErrorMessage(null);
    setNotice(null);
    setExpiredLink(false);
    setUnconfirmed(null);
    heading.current?.focus();
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (loading) return;
    setExpiredLink(false);
    setUnconfirmed(null);
    setLoading(true);
    setErrorMessage(null);
    setNotice(null);
    try {
      if (mode === "forgot") {
        const { error } = await resetPassword(email);
        if (error) setErrorMessage(await explain(error));
        else {
          setNotice(t("reset_sent"));
          setMode("login");
          setPassword("");
        }
      } else if (mode === "signup") {
        const { passwordRefusal } = await import("@/lib/password-policy");
        const refusal = passwordRefusal(password, email, settings.passwordMinLength);
        if (refusal) return setErrorMessage(t(`policy.${refusal}`, { min: settings.passwordMinLength }));
        const { error, signedIn } = await (settings.openSignup ? signUp(email, password, fullName) : signUp(email, password, fullName, invitation.trim()));
        if (error) return setErrorMessage(await explain(error, settings.passwordMinLength));
        if (!settings.openSignup) setPendingInvitation(invitation.trim());
        // Account usable at once (no confirmation e-mail): go straight to company setup.
        if (signedIn) navigate("/");
        else {
          setNotice(t("check_email"));
          setMode("login");
          setPassword("");
        }
      } else {
        const { error } = await signIn(email, password);
        if (error) {
          const attempts = failures + 1;
          setFailures(attempts);
          if (error.code === "email_not_confirmed") setUnconfirmed(email);
          // Le serveur ne dit pas qu'un compte est verrouillé (cela révélerait qu'il existe) : l'attente est rappelée à tous.
          setErrorMessage(await explain(error) + (error.code === "invalid_credentials" && attempts >= 3 ? ` ${t("wrong_login_again")}` : ""));
        } else navigate(destination, { replace: true });
      }
    } catch {
      setErrorMessage(t("service_unreachable"));
    } finally { setLoading(false); }
  }

  if (recovery) return <Navigate to="/reset-password" replace />;
  if (user && !loading) return <Navigate to={destination} replace />;

  return <AuthShell>
    <Card className="shadow-sm">
      <CardHeader className="gap-2 p-6 sm:p-8">
        <h1 ref={heading} tabIndex={-1} className="text-2xl font-semibold tracking-tight outline-none">{copy.title}</h1>
        <CardDescription className="leading-relaxed">{copy.description}</CardDescription>
      </CardHeader>
      <CardContent className="px-6 pb-0 pt-0 sm:px-8">
        <div className="grid gap-4">
          {errorMessage && <Alert variant="destructive" className="bg-destructive text-destructive-foreground"><AlertDescription>{errorMessage}</AlertDescription></Alert>}
          {unconfirmed && <Suspense fallback={null}><ResendConfirmation key={unconfirmed} email={unconfirmed} /></Suspense>}
          {expiredLink && !errorMessage && <Alert><AlertDescription>{t("link_expired")}</AlertDescription></Alert>}
          {notice && <p role="status" className="rounded-md border border-border bg-muted p-3 text-sm leading-relaxed">{notice}</p>}
          {mode === "login" && settings.sessionLogin && <Suspense fallback={null}><SessionLoginButton onError={setErrorMessage} /></Suspense>}
          {!recoveryByAdmin && <form onSubmit={handleSubmit} aria-label={copy.title} aria-busy={loading}>
            <fieldset disabled={loading} className="grid min-w-0 gap-5">
              <legend className="sr-only">{copy.title}</legend>
              {mode === "signup" && <div className="grid gap-2">
                <Label htmlFor="auth-name">{t("full_name")}</Label>
                <Input id="auth-name" name="name" type="text" autoComplete="name" placeholder={t("full_name_placeholder")}
                  value={fullName} onChange={event => setFullName(event.target.value)} required className="h-12 text-base" />
              </div>}
              {mode === "signup" && !settings.openSignup && <div className="grid gap-2">
                <Label htmlFor="auth-invitation">{t("invitation_code")}</Label>
                <Input id="auth-invitation" name="invitation" autoComplete="off" autoCapitalize="characters" spellCheck={false} aria-describedby="invitation-help"
                  value={invitation} onChange={event => setInvitation(event.target.value)} required className="h-12 text-base" />
                <p id="invitation-help" className="text-xs leading-relaxed text-muted-foreground">{t("invitation_help")}</p>
              </div>}
              <div className="grid gap-2">
                <Label htmlFor="auth-email">{t(byName ? "identifier" : "email")}</Label>
                <Input id="auth-email" name="email" type={byName ? "text" : "email"} inputMode="email" autoComplete="username" autoCapitalize="none" spellCheck={false}
                  placeholder={t("email_placeholder")} value={email} onChange={event => setEmail(event.target.value)} required className="h-12 text-base" />
              </div>
              {mode !== "forgot" && <div className="grid gap-2">
                <Label htmlFor="auth-password">{t("secret")}</Label>
                <PasswordInput key={mode} id="auth-password" name="password" autoComplete={mode === "signup" ? "new-password" : "current-password"}
                  value={password} onChange={event => setPassword(event.target.value)} required
                  aria-describedby={mode === "signup" ? "password-help" : undefined} />
                {mode === "signup" && <Suspense fallback={null}><PasswordHint id="password-help" password={password} email={email} minLength={settings.passwordMinLength} /></Suspense>}
              </div>}
              {mode === "login" && <Button type="button" variant="link" className="h-auto min-h-11 justify-self-end whitespace-normal p-0 text-right"
                onClick={() => changeMode("forgot")}>{t("forgot_link")}</Button>}
              <Button type="submit" variant={mode === "login" && settings.sessionLogin ? "outline" : "default"} className="h-auto min-h-12 w-full whitespace-normal py-3">
                {loading ? <Loader2 aria-hidden="true" className="animate-spin" /> : <ArrowRight aria-hidden="true" />}
                {loading ? t("wait") : copy.action}
              </Button>
            </fieldset>
          </form>}
        </div>
      </CardContent>
      <CardFooter className="flex flex-wrap justify-center gap-x-1 gap-y-0 px-6 pb-6 pt-5 text-center sm:px-8 sm:pb-8">
        <span className="text-sm text-muted-foreground">{mode === "login" ? t("new_here") : t("have_account")}</span>
        <Button type="button" variant="link" disabled={loading} className="h-auto min-h-11 whitespace-normal px-1"
          onClick={() => changeMode(mode === "login" ? "signup" : "login")}>
          {mode === "login" ? t("signup.title") : t("login.action")}
        </Button>
        {mode === "login" && <p className="basis-full pt-2 text-xs leading-relaxed text-muted-foreground">{t("help")}</p>}
      </CardFooter>
    </Card>
  </AuthShell>;
}
