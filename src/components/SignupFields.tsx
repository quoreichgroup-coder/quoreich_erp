import { useTranslation } from "react-i18next";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

// Même fichier à la demande : tout ce qui entoure l'inscription.
export { PasswordHint } from "@/components/PasswordHint";
export { ResendConfirmation } from "@/components/ResendConfirmation";

/** Champs propres à l'inscription, hors du premier chargement : nom, et code d'invitation quand l'installation l'exige. */
export function SignupFields({ name, onName, invitation, onInvitation }: { name: string; onName: (v: string) => void; invitation: string | null; onInvitation: (v: string) => void }) {
  const { t } = useTranslation("auth");
  return <>
    <div className="grid gap-2">
      <Label htmlFor="auth-name">{t("full_name")}</Label>
      <Input id="auth-name" name="name" type="text" autoComplete="name" placeholder={t("full_name_placeholder")} value={name} onChange={event => onName(event.target.value)} required className="h-12 text-base" />
    </div>
    {invitation !== null && <div className="grid gap-2">
      <Label htmlFor="auth-invitation">{t("invitation_code")}</Label>
      <Input id="auth-invitation" name="invitation" autoComplete="off" autoCapitalize="characters" spellCheck={false} aria-describedby="invitation-help"
        value={invitation} onChange={event => onInvitation(event.target.value)} required className="h-12 text-base" />
      <p id="invitation-help" className="text-xs leading-relaxed text-muted-foreground">{t("invitation_help")}</p>
    </div>}
  </>;
}
