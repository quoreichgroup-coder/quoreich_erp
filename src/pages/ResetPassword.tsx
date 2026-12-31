import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { useAuth } from "@/contexts/AuthContext";
import { AuthShell } from "@/components/AuthShell";
import { ChangePasswordForm } from "@/components/ChangePasswordForm";
import { MfaFirst } from "@/components/MfaScreen";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";

/** Arrivée par le lien « mot de passe oublié ». La réinitialisation en cours est tenue par AuthContext (voir auth-link). */
export default function ResetPassword() {
  const { t } = useTranslation(["common", "auth"]);
  const navigate = useNavigate();
  const { loading, recovery, signOut } = useAuth();

  if (loading) return <AuthShell><p role="status" className="text-center text-sm text-muted-foreground">{t("auth:wait")}</p></AuthShell>;

  if (!recovery) return <AuthShell>
    <Card><CardHeader>
      <h1 className="text-xl font-semibold">{t("password.link_unavailable")}</h1>
      <CardDescription>{t("password.link_invalid")}</CardDescription>
    </CardHeader><CardContent className="grid gap-3">
      <Button asChild className="h-auto min-h-11 w-full whitespace-normal py-2"><Link to="/login?mode=forgot">{t("password.request_new_link")}</Link></Button>
      <Button asChild variant="outline" className="h-auto min-h-11 w-full whitespace-normal py-2"><Link to="/login">{t("password.back_to_sign_in")}</Link></Button>
    </CardContent></Card>
  </AuthShell>;

  return <MfaFirst resetting><AuthShell>
    <Card><CardHeader className="p-6 sm:p-8">
      <h1 className="text-2xl font-semibold">{t("password.new")}</h1>
      <CardDescription>{t("password.new_hint")}</CardDescription>
    </CardHeader><CardContent className="grid gap-3 px-6 pb-6 sm:px-8 sm:pb-8">
      <ChangePasswordForm mode="recovery" onDone={() => { toast.success(t("password.updated")); navigate("/", { replace: true }); }} />
      <Button type="button" variant="ghost" className="min-h-11" onClick={async () => { await signOut("local"); navigate("/login", { replace: true }); }}>{t("actions.cancel")}</Button>
    </CardContent></Card>
  </AuthShell></MfaFirst>;
}
