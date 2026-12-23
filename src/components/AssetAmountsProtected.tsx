import { LockKeyhole } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

export function AssetAmountsProtected() {
  const { t } = useTranslation("assets");
  return (
    <Alert role="status">
      <LockKeyhole className="size-4" />
      <AlertTitle>{t("shared.amounts_protected_title")}</AlertTitle>
      <AlertDescription>{t("shared.amounts_protected_description")}</AlertDescription>
    </Alert>
  );
}
