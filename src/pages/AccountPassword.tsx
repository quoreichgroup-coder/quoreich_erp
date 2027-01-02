import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { Breadcrumb } from "@/components/Breadcrumb";
import { ChangePasswordForm } from "@/components/ChangePasswordForm";
import { DevicesSection } from "@/components/DevicesSection";
import { DirectorySection } from "@/components/DirectorySection";
import { SsoSection } from "@/components/SsoSection";
import { MfaSection } from "@/components/MfaSection";
import { PasskeySection } from "@/components/PasskeySection";
import { PageHeader } from "@/components/PageHeader";
import { PageShell } from "@/components/PageShell";
import { useOwnDirectory } from "@/lib/directory";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";

/** Sécurité du compte, depuis le menu utilisateur : double authentification, appareils connectés et mot de passe. */
export default function AccountPassword() {
  const { t } = useTranslation(["auth", "common", "security"]);
  const navigate = useNavigate();
  const directory = useOwnDirectory().data;
  return <PageShell>
    <Breadcrumb items={[{ label: t("common:account.menu") }, { label: t("security:account.page_title") }]} />
    <PageHeader title={t("security:account.page_title")} />
    <div className="grid gap-6">
      <MfaSection />
      <PasskeySection />
      <DevicesSection />
      {directory && <DirectorySection own={directory} />}
      {directory?.has_password !== false && <SsoSection />}
      {directory?.has_password !== false && <Card className="max-w-lg"><CardHeader className="p-6"><h2 className="text-lg font-semibold">{t("change.title")}</h2><CardDescription>{t("change.description")}</CardDescription></CardHeader>
        <CardContent className="px-6 pb-6">
          <ChangePasswordForm onDone={() => { toast.success(t("common:password.updated")); navigate("/"); }} />
        </CardContent></Card>}
    </div>
  </PageShell>;
}
