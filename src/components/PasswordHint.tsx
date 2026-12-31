import { Check, Info } from "lucide-react";
import { useTranslation } from "react-i18next";
import { passwordRefusal } from "@/lib/password-policy";

/** Règle du nouveau mot de passe, précisée au fil de la saisie. */
export function PasswordHint({ id, password, email, minLength }: { id: string; password: string; email?: string | null; minLength: number }) {
  const { t } = useTranslation("auth");
  const refusal = password ? passwordRefusal(password, email, minLength) : null;
  const ok = Boolean(password) && !refusal;
  const Icon = ok ? Check : Info;
  return <p id={id} role="status" className="flex items-start gap-2 text-xs leading-relaxed text-muted-foreground">
    <Icon aria-hidden="true" className={ok ? "mt-0.5 size-3.5 shrink-0 text-success" : "mt-0.5 size-3.5 shrink-0"} />
    <span>{ok ? t("policy.ok") : refusal ? t(`policy.${refusal}`, { min: minLength }) : t("policy.rule", { min: minLength })}</span>
  </p>;
}
