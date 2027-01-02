import { useState } from "react";
import { Fingerprint, Loader2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { passkeyErrorMessage, passkeySupported, signInWithPasskey } from "@/lib/passkey";

/** Entrer avec une clé d'accès : sur la page de connexion, ou à la place du mot de passe ou du code du compte `only`. */
export function PasskeyButton({ only, onDone }: { only?: string; onDone?: () => void }) {
  const { t } = useTranslation(["security", "auth"]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!passkeySupported()) return null;
  const enter = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try { await signInWithPasskey(only); onDone?.(); }
    catch (e) { setError(passkeyErrorMessage(e)); }
    finally { setBusy(false); }
  };
  return <div className="grid gap-3">
    {error && <Alert variant="destructive" className="bg-destructive text-destructive-foreground"><AlertDescription>{error}</AlertDescription></Alert>}
    <Button type="button" variant="outline" disabled={busy} aria-busy={busy} className="h-auto min-h-12 w-full whitespace-normal py-3" onClick={() => void enter()}>
      {busy ? <Loader2 aria-hidden="true" className="animate-spin" /> : <Fingerprint aria-hidden="true" />}{t(busy ? "auth:wait" : "passkey.enter")}</Button>
  </div>;
}
