import { useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { PasswordInput } from "@/components/PasswordInput";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { useOptionalAuth } from "@/contexts/AuthContext";
import { linkSso, ownSso, ssoErrorMessage, type OwnSso } from "@/lib/sso";

/** Rattacher son compte au fournisseur de l'entreprise (Microsoft, Google…) : mot de passe QERP, puis connexion chez lui. */
export function SsoSection() {
  const { t } = useTranslation("security");
  const user = useOptionalAuth()?.user?.id;
  const rows = useQuery({ queryKey: ["own-sso", user], enabled: Boolean(user), retry: false, queryFn: ownSso }).data ?? [];
  if (!rows.length) return null;
  return <Card className="max-w-lg"><CardHeader className="p-6"><h2 className="text-lg font-semibold">{t("sso.account_title")}</h2>
    <CardDescription>{t(rows.some(c => c.linked) ? "sso.account_linked" : "sso.account_help")}</CardDescription></CardHeader>
    <CardContent className="grid gap-5 px-6 pb-6">{rows.map(c => c.linked ? <p key={c.id} className="text-sm">{t("directory.account_with", { label: c.label })}</p> : <LinkForm key={c.id} connection={c} />)}</CardContent></Card>;
}

function LinkForm({ connection }: { connection: OwnSso }) {
  const { t } = useTranslation(["security", "auth"]);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try { await linkSso(connection.id, password); }
    catch (e) { setError(ssoErrorMessage(e)); setBusy(false); }
  }
  return <form onSubmit={submit} aria-label={connection.label} aria-busy={busy}><fieldset disabled={busy} className="grid min-w-0 gap-4">
    <legend className="mb-3 text-sm font-medium">{connection.label}</legend>
    {error && <Alert variant="destructive" className="bg-destructive text-destructive-foreground"><AlertDescription>{error}</AlertDescription></Alert>}
    {connection.required && <p className="text-sm text-muted-foreground">{t("sso.account_required")}</p>}
    <div className="grid gap-2"><Label htmlFor={`sso-current-${connection.id}`}>{t("directory.link_current")}</Label>
      <PasswordInput id={`sso-current-${connection.id}`} autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} required /></div>
    <Button type="submit" className="h-auto min-h-12 whitespace-normal py-3">{t(busy ? "auth:wait" : "directory.link")}</Button>
  </fieldset></form>;
}
