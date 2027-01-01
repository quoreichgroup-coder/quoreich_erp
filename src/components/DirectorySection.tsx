import { useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { PasswordInput } from "@/components/PasswordInput";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { authErrorMessage } from "@/lib/auth-errors";
import { linkDirectory, type OwnDirectory } from "@/lib/directory";

/** Compte d'entreprise du titulaire : déjà rattaché, ou à rattacher en prouvant les deux comptes. */
export function DirectorySection({ own }: { own: OwnDirectory }) {
  const { t } = useTranslation(["security", "auth"]);
  const linked = own.connections.filter(c => c.linked);
  const open = own.has_password ? own.connections.filter(c => !c.linked) : [];
  if (!linked.length && !open.length && own.has_password) return null;
  return <Card className="max-w-lg"><CardHeader className="p-6"><h2 className="text-lg font-semibold">{t("directory.account_title")}</h2>
    <CardDescription>{t(open.length ? "directory.account_link" : "directory.account_linked")}</CardDescription></CardHeader>
    <CardContent className="grid gap-5 px-6 pb-6">
      {linked.map(c => <p key={c.id} className="text-sm">{t("directory.account_with", { label: c.label })}</p>)}
      {!own.has_password && <p className="text-sm text-muted-foreground">{t("auth:errors.password_managed_by_company")}</p>}
      {open.map(c => <LinkForm key={c.id} id={c.id} label={c.label} />)}
    </CardContent></Card>;
}

function LinkForm({ id, label }: { id: string; label: string }) {
  const { t } = useTranslation(["security", "auth"]);
  const queryClient = useQueryClient();
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [current, setCurrent] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const { password_removed } = await linkDirectory({ connection: id, identifier, password, current_password: current });
      toast.success(t(password_removed ? "directory.link_done" : "directory.link_done_admin"));
      await queryClient.invalidateQueries({ queryKey: ["own-directory"] });
    } catch (e) { setError(authErrorMessage(e)); }
    finally { setBusy(false); }
  }

  return <form onSubmit={submit} aria-label={label} aria-busy={busy}><fieldset disabled={busy} className="grid min-w-0 gap-4">
    <legend className="mb-3 text-sm font-medium">{label}</legend>
    {error && <Alert variant="destructive" className="bg-destructive text-destructive-foreground"><AlertDescription>{error}</AlertDescription></Alert>}
    <div className="grid gap-2"><Label htmlFor={`dir-name-${id}`}>{t("directory.link_identifier")}</Label>
      <Input id={`dir-name-${id}`} autoComplete="off" autoCapitalize="none" spellCheck={false} className="h-12 text-base" value={identifier} onChange={e => setIdentifier(e.target.value)} required /></div>
    <div className="grid gap-2"><Label htmlFor={`dir-secret-${id}`}>{t("directory.link_password")}</Label>
      <PasswordInput id={`dir-secret-${id}`} autoComplete="off" value={password} onChange={e => setPassword(e.target.value)} required /></div>
    <div className="grid gap-2"><Label htmlFor={`dir-current-${id}`}>{t("directory.link_current")}</Label>
      <PasswordInput id={`dir-current-${id}`} autoComplete="current-password" value={current} onChange={e => setCurrent(e.target.value)} required /></div>
    <Button type="submit" className="h-auto min-h-12 whitespace-normal py-3">{t("directory.link")}</Button>
  </fieldset></form>;
}
