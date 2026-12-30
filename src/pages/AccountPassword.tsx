import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { Breadcrumb } from "@/components/Breadcrumb";
import { ChangePasswordForm } from "@/components/ChangePasswordForm";
import { PageHeader } from "@/components/PageHeader";
import { PageShell } from "@/components/PageShell";
import { Card, CardContent } from "@/components/ui/card";

/** Changer son mot de passe, depuis le menu utilisateur. */
export default function AccountPassword() {
  const { t } = useTranslation(["auth", "common"]);
  const navigate = useNavigate();
  return <PageShell>
    <Breadcrumb items={[{ label: t("common:account.menu") }, { label: t("change.title") }]} />
    <PageHeader title={t("change.title")} />
    <p className="max-w-prose text-sm text-muted-foreground">{t("change.description")}</p>
    <Card className="max-w-lg"><CardContent className="p-6">
      <ChangePasswordForm onDone={() => { toast.success(t("common:password.updated")); navigate("/"); }} />
    </CardContent></Card>
  </PageShell>;
}
