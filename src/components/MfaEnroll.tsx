import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { supabase } from "@/integrations/supabase/client";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RecoveryCodes } from "@/components/RecoveryCodes";
import { authErrorMessage } from "@/lib/auth-errors";
import { digits, NETWORK_CHANGED, newRecoveryCodes, verifyCode } from "@/lib/mfa";

interface Pending { id: string; secret: string; qr: string }

/** Enregistrement d'une application d'authentification : QR code, premier code, puis codes de secours à garder. */
export function MfaEnroll({ onDone }: { onDone: () => void }) {
  const { t } = useTranslation(["security", "auth", "common"]);
  const [pending, setPending] = useState<Pending | null>(null);
  const [code, setCode] = useState("");
  const [codes, setCodes] = useState<string[] | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);

  const start = useCallback(async () => {
    setError(null);
    try {
      // Un essai abandonné laisse une application jamais confirmée : on la retire avant d'en proposer une autre.
      const { data: known } = await supabase.auth.mfa.listFactors();
      for (const f of known?.all ?? []) if (f.status === "unverified") await supabase.auth.mfa.unenroll({ factorId: f.id });
      const { data, error: refused } = await supabase.auth.mfa.enroll({ factorType: "totp", issuer: "QERP", friendlyName: `QERP ${new Date().toISOString()}` });
      if (refused) return setError(authErrorMessage(refused));
      const { default: QRCode } = await import("qrcode");
      setPending({ id: data.id, secret: data.totp.secret, qr: await QRCode.toDataURL(data.totp.uri, { margin: 2, width: 208 }) });
    } catch { setError(t("auth:service_unreachable")); }
  }, [t]);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void start();
  }, [start]);

  const createCodes = useCallback(async () => {
    setBusy(true);
    setError(null);
    try { setCodes(await newRecoveryCodes()); }
    catch { setError(t("enroll.codes_failed")); }
    finally { setBusy(false); }
  }, [t]);

  async function verify(event: FormEvent) {
    event.preventDefault();
    if (busy || !pending) return;
    if (code.length !== 6) return setError(t("challenge.six_digits"));
    setBusy(true);
    setError(null);
    try {
      const refused = await verifyCode(pending.id, code);
      if (refused) { if (refused.code !== NETWORK_CHANGED) setCode(""); return setError(authErrorMessage(refused)); }
      setConfirmed(true);
      await createCodes();
    } catch { setError(t("auth:service_unreachable")); }
    finally { setBusy(false); }
  }

  const alert = error && <Alert variant="destructive" className="bg-destructive text-destructive-foreground"><AlertDescription>{error}</AlertDescription></Alert>;
  if (codes) return <RecoveryCodes codes={codes} onDone={onDone} />;
  if (confirmed) return <div className="grid gap-4">{alert}<Button type="button" disabled={busy} className="min-h-12" onClick={() => void createCodes()}>{t(busy ? "auth:wait" : "enroll.create_codes")}</Button></div>;
  if (!pending) return <div className="grid gap-4">{alert ?? <p role="status" className="text-sm text-muted-foreground">{t("auth:wait")}</p>}
    {error && <Button type="button" variant="outline" className="min-h-11" onClick={() => void start()}>{t("common:actions.retry")}</Button>}</div>;

  return <form onSubmit={verify} aria-label={t("enroll.title")} aria-busy={busy} className="grid gap-5">
    {alert}
    <ol className="grid gap-5 text-sm leading-relaxed">
      <li><strong className="font-semibold">{t("enroll.step_app")}</strong><p className="text-muted-foreground">{t("enroll.step_app_help")}</p></li>
      <li className="grid gap-3"><div><strong className="font-semibold">{t("enroll.step_scan")}</strong><p className="text-muted-foreground">{t("enroll.step_scan_help")}</p></div>
        <img src={pending.qr} alt={t("enroll.qr_alt")} width={208} height={208} className="mx-auto rounded-md border bg-card" />
        <details className="text-muted-foreground"><summary className="flex min-h-11 cursor-pointer items-center">{t("enroll.manual")}</summary>
          <code data-testid="mfa-secret" className="block select-all break-all rounded-md bg-muted p-3 font-mono text-foreground">{pending.secret.match(/.{1,4}/g)?.join(" ")}</code></details></li>
      <li className="grid gap-2"><Label htmlFor="mfa-first-code" className="text-sm font-semibold">{t("enroll.step_code")}</Label>
        <Input id="mfa-first-code" name="one-time-code" autoComplete="one-time-code" inputMode="numeric" className="min-h-12 text-center font-mono text-xl tracking-[0.4em]" value={code} onChange={e => setCode(digits(e.target.value))} required /></li>
    </ol>
    <Button type="submit" disabled={busy} className="min-h-12 w-full">{t(busy ? "auth:wait" : "enroll.submit")}</Button>
  </form>;
}
