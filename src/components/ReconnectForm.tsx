import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { PasskeyButton } from "@/components/PasskeyButton";
import { SsoResume, useOwnPasskeys, useOwnSso } from "@/components/SsoResume";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/contexts/AuthContext";
import { authErrorMessage } from "@/lib/auth-errors";
import { sessionId } from "@/lib/idle";
import { closeSessions, digits, NETWORK_CHANGED } from "@/lib/mfa";
import { checkUnlock, checkUnlockCode, finishUnlock, type Unlock } from "@/lib/unlock";

/** Reprise de la session du même compte : mot de passe, puis code de l'application s'il en a une. */
export function ReconnectForm({ onDone, submit: action }: { onDone?: () => void; submit?: string }) {
  const { t } = useTranslation(["security", "auth"]);
  const { user, session } = useAuth();
  const sso = useOwnSso();
  const passkeys = useOwnPasskeys();
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [unlock, setUnlock] = useState<Unlock | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (unlock && code.length !== 6) return setError(t("challenge.six_digits"));
    const previous = sessionId(session?.access_token);
    setBusy(true);
    setError(null);
    try {
      let next = unlock;
      if (next) {
        const refused = await checkUnlockCode(next, code);
        if (refused) { if (refused.code !== NETWORK_CHANGED) setCode(""); return setError(authErrorMessage(refused)); }
      } else {
        const checked = await checkUnlock(user?.email ?? "", password);
        if (!checked.unlock) return setError(authErrorMessage(checked.error));
        next = checked.unlock;
        if (next.factorId) return setUnlock(next);
      }
      const { error: refused } = await finishUnlock(next);
      if (refused) return setError(authErrorMessage(refused));
      // L'ancienne session, refusée par le serveur, ne reste pas dans la liste des appareils.
      if (previous) void closeSessions(previous).catch(() => undefined);
      onDone?.();
    } catch { setError(t("auth:service_unreachable")); }
    finally { setBusy(false); }
  }

  // Compte rattaché au fournisseur de l'entreprise : son mot de passe QERP n'ouvre plus rien, ou seulement en secours.
  if (sso?.required) return <SsoResume onDone={onDone} />;
  return <div className="grid gap-4 text-left"><form onSubmit={submit} aria-label={t("lock.title")} aria-busy={busy} className="grid gap-4">
    {error && <Alert variant="destructive" className="bg-destructive text-destructive-foreground"><AlertDescription>{error}</AlertDescription></Alert>}
    <p className="break-all text-sm font-medium">{user?.email}</p>
    {/* Le compte est nommé pour le gestionnaire de mots de passe du navigateur. */}
    <input type="email" name="username" autoComplete="username" value={user?.email ?? ""} readOnly hidden />
    <div className="grid gap-2">
      <Label htmlFor="lock-field">{t(unlock ? "challenge.label" : "lock.password")}</Label>
      {unlock
        ? <Input key="code" id="lock-field" autoFocus name="one-time-code" autoComplete="one-time-code" inputMode="numeric" className="min-h-12 text-center font-mono text-xl tracking-[0.4em]" value={code} onChange={e => setCode(digits(e.target.value))} required />
        : <Input key="password" id="lock-field" autoFocus type="password" name="password" autoComplete="current-password" className="min-h-12" value={password} onChange={e => setPassword(e.target.value)} required />}
    </div>
    <Button type="submit" disabled={busy} className="min-h-12 w-full">{busy ? t("auth:wait") : action ?? t("lock.submit")}</Button>
  </form>
    {passkeys && <PasskeyButton only={user?.id} onDone={onDone} />}
    {sso && <SsoResume onDone={onDone} secondary />}
  </div>;
}
