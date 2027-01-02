import { useState, type FormEvent } from "react";
import { Building2, Loader2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";
import { PasskeyButton } from "@/components/PasskeyButton";
import { SessionLoginButton } from "@/components/SessionLoginButton";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { AuthSettings } from "@/hooks/use-auth-settings";
import { passkeySupported } from "@/lib/passkey";
import { lastCompany, rememberCompany, signInWithCompany, SsoError, ssoErrorMessage } from "@/lib/sso";

/** Façons d'entrer autres que le formulaire, dans un seul fichier à la demande : session de l'ordinateur au-dessus, clé d'accès et compte de l'entreprise au-dessous. */
export default function OtherLogin(p: { onError: (message: string | null) => void } | { settings: AuthSettings; from: string }) {
  const { t } = useTranslation("security");
  if ("onError" in p) return <SessionLoginButton {...p} />;
  const { sso } = p.settings;
  const passkey = Boolean(p.settings.passkeys) && passkeySupported();
  const company = sso && (sso.by_code || sso.choices.length > 0) ? sso : null;
  if (!passkey && !company) return null;
  return <div className="grid gap-4">
    <p className="flex items-center gap-3 text-sm text-muted-foreground before:h-px before:flex-1 before:bg-border after:h-px after:flex-1 after:bg-border">{t("sso.or")}</p>
    {passkey && <PasskeyButton />}
    {company && <SsoLogin sso={company} from={p.from} />}
  </div>;
}

/** L'autre façon d'entrer : le compte Microsoft, Google… de l'entreprise. Un lien `/login?entreprise=<code>` remplit le code. */
function SsoLogin({ sso, from }: { sso: NonNullable<AuthSettings["sso"]>; from: string }) {
  const { t } = useTranslation(["security", "auth"]);
  const given = useSearchParams()[0].get("entreprise") ?? "";
  const [last, setLast] = useState(lastCompany);
  const [code, setCode] = useState(given);
  const [asking, setAsking] = useState(given !== "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const choices = sso.by_code ? last ? [last] : [] : sso.choices;

  const go = async (company: string) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try { await signInWithCompany(company, from); }
    catch (e) {
      if (e instanceof SsoError && e.code === "sso_unknown" && company === last?.code) { rememberCompany(null); setLast(null); }
      setError(ssoErrorMessage(e));
      setBusy(false);
    }
  };
  const submit = (event: FormEvent) => { event.preventDefault(); void go(code); };

  return <div className="grid gap-4">
    {error && <Alert variant="destructive" className="bg-destructive text-destructive-foreground"><AlertDescription>{error}</AlertDescription></Alert>}
    {choices.map(c => <Button key={c.code} type="button" variant="outline" disabled={busy} aria-busy={busy} className="h-auto min-h-12 w-full whitespace-normal py-3" onClick={() => void go(c.code)}>
      {busy ? <Loader2 aria-hidden="true" className="animate-spin" /> : <Building2 aria-hidden="true" />}{t("sso.with", { label: c.label })}</Button>)}
    {sso.by_code && !asking && <Button type="button" variant={choices.length ? "link" : "outline"} disabled={busy} className="h-auto min-h-11 w-full whitespace-normal py-3" onClick={() => setAsking(true)}>
      {t(choices.length ? "sso.another" : "sso.company")}</Button>}
    {sso.by_code && asking && <form onSubmit={submit} aria-label={t("sso.company")} aria-busy={busy}><fieldset disabled={busy} className="grid min-w-0 gap-4">
      <div className="grid gap-2"><Label htmlFor="sso-code">{t("sso.code")}</Label>
        <Input id="sso-code" autoComplete="off" autoCapitalize="characters" spellCheck={false} aria-describedby="sso-code-help" className="h-12 text-base" value={code} onChange={e => setCode(e.target.value)} autoFocus={!given} required />
        <p id="sso-code-help" className="text-xs leading-relaxed text-muted-foreground">{t("sso.code_help")}</p></div>
      <Button type="submit" variant="outline" className="h-auto min-h-12 w-full whitespace-normal py-3">{t(busy ? "auth:wait" : "sso.company")}</Button>
    </fieldset></form>}
  </div>;
}
