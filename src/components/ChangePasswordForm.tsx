import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/contexts/AuthContext";
import { useAuthSettings } from "@/hooks/use-auth-settings";
import { authErrorMessage } from "@/lib/auth-errors";
import { passwordRefusal } from "@/lib/password-policy";
import { MfaChallenge } from "@/components/MfaChallenge";
import { mfaStatus } from "@/lib/mfa";
import { PasswordHint } from "@/components/PasswordHint";
import { PasswordInput } from "@/components/PasswordInput";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";

/**
 * Nouveau mot de passe. `mode="recovery"` : arrivée par un lien reçu par e-mail, le mot de passe actuel est inconnu et
 * n'est pas demandé. Sinon il est toujours exigé, pour qu'une session laissée ouverte ne suffise pas à prendre le compte.
 */
export function ChangePasswordForm({ mode = "change", provisional = false, onDone }: {
  mode?: "change" | "recovery"; provisional?: boolean; onDone: () => void;
}) {
  const { t } = useTranslation(["auth", "common"]);
  const { user, changePassword } = useAuth();
  const { passwordMinLength } = useAuthSettings();
  const [current, setCurrent] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [factor, setFactor] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (loading) return;
    const refusal = passwordRefusal(password, user?.email, passwordMinLength);
    if (refusal) return setError(t(`policy.${refusal}`, { min: passwordMinLength }));
    if (password !== confirm) return setError(t("common:password.mismatch"));
    setLoading(true);
    setError(null);
    try {
      const { error: refused } = await changePassword(password, mode === "recovery" ? undefined : current);
      if (refused?.code === "insufficient_aal") {
        // Entrée par une clé d'accès, dans le nuage : Supabase veut quand même le code de l'application pour ce changement.
        const status = await mfaStatus().catch(() => null);
        if (status?.enrolled && status.factor_id) return setFactor(status.factor_id);
      }
      if (refused) setError(authErrorMessage(refused, passwordMinLength));
      else { setCurrent(""); setPassword(""); setConfirm(""); onDone(); }
    } catch { setError(t("service_unreachable")); }
    finally { setLoading(false); }
  }

  if (factor) return <div className="grid gap-4"><p role="status" className="text-sm">{t("errors.insufficient_aal")}</p><MfaChallenge factorId={factor} onDone={() => setFactor(null)} /></div>;
  return <form onSubmit={submit} aria-label={t("common:password.new")} aria-busy={loading}>
    <fieldset disabled={loading} className="grid min-w-0 gap-5">
      <legend className="sr-only">{t("common:password.new")}</legend>
      {error && <Alert variant="destructive" className="bg-destructive text-destructive-foreground"><AlertDescription>{error}</AlertDescription></Alert>}
      {mode === "change" && <div className="grid gap-2">
        <Label htmlFor="password-current">{t(provisional ? "change.provisional" : "change.current")}</Label>
        <PasswordInput id="password-current" name="current-password" autoComplete="current-password" value={current} onChange={e => setCurrent(e.target.value)} required />
      </div>}
      <div className="grid gap-2">
        <Label htmlFor="password-new">{t("common:password.new")}</Label>
        <PasswordInput id="password-new" name="password" autoComplete="new-password" aria-describedby="password-new-help" value={password} onChange={e => setPassword(e.target.value)} required />
        <PasswordHint id="password-new-help" password={password} email={user?.email} minLength={passwordMinLength} />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="password-confirm">{t("common:password.confirm")}</Label>
        <PasswordInput id="password-confirm" name="confirm-password" autoComplete="new-password" value={confirm} onChange={e => setConfirm(e.target.value)} required />
      </div>
      <Button type="submit" className="h-auto min-h-12 w-full whitespace-normal py-3">{t(loading ? "common:password.updating" : "common:password.update")}</Button>
    </fieldset>
  </form>;
}
