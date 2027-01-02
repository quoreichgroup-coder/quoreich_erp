import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { PasskeyButton } from "@/components/PasskeyButton";
import { supabase } from "@/integrations/supabase/client";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { authErrorMessage } from "@/lib/auth-errors";
import { consumeRecoveryCode, digits, NETWORK_CHANGED, removeMfa, verifyCode } from "@/lib/mfa";

/**
 * Second facteur à la connexion : code de l'application, ou code de secours. `resetting` : arrivée par un lien « mot de
 * passe oublié » ; un code de secours y retire aussi l'application, que le serveur exigerait sinon pour changer le mot de passe.
 * `passkeyOf` : compte qui a une clé d'accès, laquelle remplace le mot de passe et le code.
 */
export function MfaChallenge({ factorId, resetting = false, passkeyOf, onDone }: { factorId: string; resetting?: boolean; passkeyOf?: string; onDone: () => void }) {
  const { t } = useTranslation(["security", "auth"]);
  const [recovery, setRecovery] = useState(false);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (!recovery && code.length !== 6) return setError(t("challenge.six_digits"));
    setBusy(true);
    setError(null);
    try {
      if (recovery) {
        if (!await consumeRecoveryCode(code)) return setError(t("challenge.recovery_refused"));
        if (resetting) { await removeMfa(); await supabase.auth.refreshSession(); }
      } else {
        const refused = await verifyCode(factorId, code);
        if (refused) { if (refused.code !== NETWORK_CHANGED) setCode(""); return setError(authErrorMessage(refused)); }
      }
      onDone();
    } catch { setError(t("auth:service_unreachable")); }
    finally { setBusy(false); }
  }

  const swap = () => { setRecovery(!recovery); setCode(""); setError(null); };
  return <div className="grid gap-3"><form onSubmit={submit} aria-label={t("challenge.title")} aria-busy={busy} className="grid gap-5">
    {error && <Alert variant="destructive" className="bg-destructive text-destructive-foreground"><AlertDescription>{error}</AlertDescription></Alert>}
    <div className="grid gap-2">
      <Label htmlFor="mfa-code">{t(recovery ? "challenge.recovery_label" : "challenge.label")}</Label>
      {recovery
        ? <Input key="recovery" id="mfa-code" autoFocus autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={40} aria-describedby="mfa-help" className="min-h-12 font-mono uppercase tracking-wider" value={code} onChange={e => setCode(e.target.value)} required />
        : <Input key="totp" id="mfa-code" autoFocus name="one-time-code" autoComplete="one-time-code" inputMode="numeric" aria-describedby="mfa-help" className="min-h-12 text-center font-mono text-xl tracking-[0.4em]" value={code} onChange={e => setCode(digits(e.target.value))} required />}
      <p id="mfa-help" className="text-xs leading-relaxed text-muted-foreground">{t(recovery ? resetting ? "challenge.recovery_reset_help" : "challenge.recovery_help" : "challenge.help")}</p>
    </div>
    <Button type="submit" disabled={busy} className="min-h-12 w-full">{t(busy ? "auth:wait" : "challenge.submit")}</Button>
    <Button type="button" variant="link" disabled={busy} className="h-auto min-h-11 whitespace-normal" onClick={swap}>{t(recovery ? "challenge.use_app" : "challenge.use_recovery")}</Button>
  </form>{passkeyOf && <PasskeyButton only={passkeyOf} onDone={onDone} />}</div>;
}
