import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { useAuth } from "@/contexts/AuthContext";
import { AuthShell } from "@/components/AuthShell";
import { ChangePasswordForm } from "@/components/ChangePasswordForm";
import { MfaFirst } from "@/components/MfaScreen";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";

/** Mot de passe provisoire (sur site) : le serveur refuse toute donnée tant qu'il n'est pas remplacé. */
export default function ProvisionalPasswordScreen() {
  const { t } = useTranslation(["common", "auth"]);
  const { signOut } = useAuth();
  return <MfaFirst><AuthShell><Card>
    <CardHeader className="p-6 sm:p-8"><h1 className="text-2xl font-semibold">{t("auth:change.required_title")}</h1><CardDescription>{t("auth:change.required_description")}</CardDescription></CardHeader>
    <CardContent className="grid gap-3 px-6 pb-6 sm:px-8 sm:pb-8">
      <ChangePasswordForm provisional onDone={() => toast.success(t("password.updated"))} />
      <Button type="button" variant="ghost" className="min-h-11" onClick={() => void signOut()}>{t("workspace.signOut")}</Button>
    </CardContent>
  </Card></AuthShell></MfaFirst>;
}
