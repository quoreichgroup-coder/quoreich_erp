import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Alert, AlertTitle, AlertDescription } from "@/components/ui/alert";
import { useAuth } from "@/contexts/AuthContext";

/** Pourquoi l'espace de travail ne s'ouvre pas : lecture impossible, session expirée ou configuration en attente. */
export default function CompanySetupNotice({ reason, onRetry }: { reason: "expired" | "error" | "waiting"; onRetry: () => void }) {
  const { signOut } = useAuth();
  const { t } = useTranslation();
  const expired = reason === "expired";
  const text = { expired: "workspace.sessionExpired", error: "workspace.setupError", waiting: "workspace.waiting" } as const;
  const hint = { expired: "workspace.sessionExpiredHint", error: "workspace.setupErrorHint", waiting: "workspace.waitingHint" } as const;
  return <main className="mx-auto max-w-xl space-y-3 p-6">
    <Alert variant={reason === "waiting" ? "default" : "destructive"}><AlertTitle>{t(text[reason])}</AlertTitle><AlertDescription>{t(hint[reason])}</AlertDescription></Alert>
    {expired ? <Button asChild><Link to="/login">{t("workspace.reconnect")}</Link></Button>
      : <Button variant="outline" onClick={onRetry}>{t("actions.retry")}</Button>}
    <Button variant="ghost" onClick={() => void signOut()}>{t("workspace.signOut")}</Button>
  </main>;
}
