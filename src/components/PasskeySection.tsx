import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Fingerprint } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { ApiHttpError } from "@/api/client";
import { MfaChallenge } from "@/components/MfaChallenge";
import { ReconnectForm } from "@/components/ReconnectForm";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { useAuthSettings } from "@/hooks/use-auth-settings";
import { appConfirm, appPrompt } from "@/lib/app-dialogs";
import { formatDate, formatDateTime } from "@/lib/locale-format";
import { mfaStatus } from "@/lib/mfa";
import { addPasskey, PasskeyError, passkeyErrorMessage, passkeyStatus, passkeySupported, removePasskey, renamePasskey, type Passkey } from "@/lib/passkey";

/** Ses clés d'accès, dans « Sécurité du compte ». En ajouter une demande d'avoir prouvé son identité à l'instant : le serveur le vérifie. */
export function PasskeySection() {
  const { t } = useTranslation(["security", "auth", "common"]);
  const { passkeys: installed } = useAuthSettings();
  const query = useQuery({ queryKey: ["passkey-status"], queryFn: passkeyStatus, retry: false, enabled: Boolean(installed) });
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** `factor` : application qui prouve l'identité ; sinon le mot de passe. */
  const [proof, setProof] = useState<{ factor: string | null } | null>(null);
  const [ready, setReady] = useState(false);
  if (!installed || query.isPending) return null;
  const status = query.data;
  // Le compte de l'entreprise ouvre QERP à sa place : rien à proposer ici.
  if (status?.refusal === "company" && !status.passkeys.length) return null;

  const run = async (action: () => Promise<unknown>, done: string) => {
    setBusy(true);
    setError(null);
    try { await action(); toast.success(done); }
    catch (e) {
      // « 403 passkey_stale » : sur site, le client de l'API ne garde que le motif.
      if ((e instanceof PasskeyError || e instanceof ApiHttpError) && e.code === "passkey_stale") {
        const mfa = await mfaStatus().catch(() => null);
        setProof({ factor: mfa?.enabled && mfa.enrolled ? mfa.factor_id : null });
      } else setError(passkeyErrorMessage(e));
    }
    // L'écran verrouillé lit le nombre de clés avec le profil.
    await Promise.all([query.refetch(), queryClient.invalidateQueries({ queryKey: ["profile"] })]);
    setBusy(false);
  };
  // Un seul appel entre le geste et la fenêtre de l'appareil : Safari l'exige.
  const add = async () => { setReady(false); await run(addPasskey, t("passkey.added")); };
  // Le navigateur n'ouvre sa fenêtre qu'après un geste : la personne appuie de nouveau.
  const proved = () => { setProof(null); setReady(true); void query.refetch(); };
  const rename = async (k: Passkey) => {
    const name = (await appPrompt(t("passkey.rename_prompt"), k.name))?.trim();
    if (name && name !== k.name) await run(() => renamePasskey(k.id, name.slice(0, 80)), t("passkey.renamed"));
  };
  const remove = async (k: Passkey) => {
    if (await appConfirm(t("passkey.remove_confirm", { name: k.name }))) await run(() => removePasskey(k.id), t("passkey.removed"));
  };

  return <Card className="max-w-lg"><CardHeader className="p-6">
    <h2 className="flex items-center gap-2 text-lg font-semibold"><Fingerprint aria-hidden="true" className="size-5" />{t("passkey.title")}</h2>
    <CardDescription>{t("passkey.description")}</CardDescription>
  </CardHeader><CardContent className="grid gap-4 px-6 pb-6">
    {error && <Alert variant="destructive" className="bg-destructive text-destructive-foreground"><AlertDescription>{error}</AlertDescription></Alert>}
    {!status ? <p role="alert" className="text-sm">{t("auth:errors.unknown")} <Button variant="link" onClick={() => void query.refetch()}>{t("common:actions.retry")}</Button></p> : <>
      {status.passkeys.length > 0 && <ul className="grid gap-3" aria-label={t("passkey.title")}>{status.passkeys.map(k => <li key={k.id} className="flex flex-wrap items-center justify-between gap-3 rounded-md border p-3">
        <div className="min-w-0 text-sm"><p className="break-words font-medium">{k.name}</p>
          <p className="text-xs text-muted-foreground">{t("passkey.created", { date: formatDate(k.created_at) })} · {k.last_used_at ? t("passkey.used", { date: formatDateTime(k.last_used_at) }) : t("passkey.never_used")}</p>
          {k.synced && <p className="text-xs text-muted-foreground">{t("passkey.synced")}</p>}</div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" className="min-h-11" disabled={busy} aria-label={t("passkey.rename_for", { name: k.name })} onClick={() => void rename(k)}>{t("passkey.rename")}</Button>
          <Button variant="outline" size="sm" className="min-h-11" disabled={busy} aria-label={t("passkey.remove_for", { name: k.name })} onClick={() => void remove(k)}>{t("passkey.remove")}</Button></div>
      </li>)}</ul>}
      {status.refusal === "disabled" || status.refusal === "company" ? <p className="text-sm">{t(`passkey.errors.${status.refusal}`)}</p>
        : !passkeySupported() ? <p className="text-sm">{t("passkey.unsupported")}</p>
          : proof ? <><p className="text-sm">{t("passkey.prove")}</p>
            {proof.factor ? <MfaChallenge factorId={proof.factor} onDone={proved} /> : <ReconnectForm onDone={proved} submit={t("challenge.submit")} />}
            <Button variant="ghost" className="min-h-11" onClick={() => setProof(null)}>{t("common:actions.cancel")}</Button></>
            : <>{ready && <p role="status" className="text-sm">{t("passkey.ready")}</p>}
              <Button className="h-auto min-h-11 justify-self-start whitespace-normal" disabled={busy || status.passkeys.length >= 10} aria-busy={busy} onClick={() => void add()}>{t(busy ? "auth:wait" : "passkey.add")}</Button></>}
    </>}
  </CardContent></Card>;
}
