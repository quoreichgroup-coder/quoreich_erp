import { useEffect, useRef, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useParams } from "react-router-dom";
import { AuthShell } from "@/components/AuthShell";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { digits, NETWORK_CHANGED } from "@/lib/mfa";
import { authErrorMessage } from "@/lib/auth-errors";
import { checkUnlockCode } from "@/lib/unlock";
import { enterWith, finishSso, resumeWithCompany, SsoError, ssoErrorMessage, takePending, type SsoPerson } from "@/lib/sso";
import type { Opened } from "@/lib/open-session";

type Pending = NonNullable<ReturnType<typeof takePending>>;
type State = { step: "busy" } | { step: "error"; message: string } | { step: "tested"; person: SsoPerson } | { step: "linked" } | { step: "closed" }
  | { step: "code"; opened: Opened; pending: Pending };
const internal = (path: string) => /^\/(?![/\\])/.test(path) ? path : "/";

/** Retour du fournisseur de l'entreprise (V780) : connexion, reprise d'un écran verrouillé (petite fenêtre), rattachement ou essai. */
export default function SsoReturn() {
  const { t } = useTranslation(["security", "auth", "common"]);
  const navigate = useNavigate();
  const { connection } = useParams();
  const queryClient = useQueryClient();
  const [state, setState] = useState<State>({ step: "busy" });
  const [back, setBack] = useState("/login");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);

  const enter = async (opened: Opened, pending: Pending) => {
    await enterWith(opened, pending);
    if (!pending.resume) {
      // Ce qui a été lu avec l'ancienne session, refusée, est vide.
      await queryClient.resetQueries();
      return navigate(internal(pending.from), { replace: true });
    }
    setState({ step: "closed" });
    window.close();
  };

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const answer = new URLSearchParams(window.location.search);
    const resume = answer.get("reprise");
    // Le code ne reste ni dans l'adresse, ni dans l'historique.
    window.history.replaceState(window.history.state, "", "/sso");
    void (async () => {
      try {
        if (resume) return await resumeWithCompany(resume);
        const pending = takePending();
        if (!pending) throw new SsoError("sso_state");
        if (pending.from !== "/") setBack(internal(pending.from));
        const done = await finishSso(pending, answer, connection);
        if (done.purpose === "test") return setState({ step: "tested", person: done.person });
        if (done.purpose === "link") return setState({ step: "linked" });
        // Une page ouverte, verrouillée, ne reçoit qu'une session complète ; sinon la garde des pages demande le code.
        if (pending.resume && done.factorId) return setState({ step: "code", opened: done, pending });
        await enter(done, pending);
      } catch (e) { setState({ step: "error", message: ssoErrorMessage(e) }); }
    })();
  });

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (state.step !== "code" || busy) return;
    if (code.length !== 6) return setError(t("challenge.six_digits"));
    setBusy(true);
    setError(null);
    try {
      const refused = await checkUnlockCode(state.opened, code);
      if (refused) { if (refused.code !== NETWORK_CHANGED) setCode(""); return setError(authErrorMessage(refused)); }
      await enter(state.opened, state.pending);
    } catch (e) { setError(ssoErrorMessage(e)); }
    finally { setBusy(false); }
  }

  const settings = back.startsWith("/settings"), account = back.startsWith("/account");
  return <AuthShell><Card>
    <CardHeader className="p-6 sm:p-8"><h1 className="text-2xl font-semibold">{t(state.step === "code" ? "challenge.title" : `sso.return.${state.step}`)}</h1>
      {state.step === "code" && <CardDescription>{t("challenge.description")}</CardDescription>}
      {state.step === "closed" && <CardDescription>{t("sso.return.closed_help")}</CardDescription>}
      {state.step === "linked" && <CardDescription>{t("sso.return.linked_help")}</CardDescription>}</CardHeader>
    <CardContent className="grid gap-4 px-6 pb-6 sm:px-8 sm:pb-8">
      {state.step === "busy" && <p role="status" className="text-sm text-muted-foreground">{t("auth:wait")}</p>}
      {state.step === "error" && <Alert variant="destructive" className="bg-destructive text-destructive-foreground"><AlertDescription>{state.message}</AlertDescription></Alert>}
      {state.step === "tested" && <div role="status" className="grid gap-1 text-sm"><p className="break-words font-medium">{[state.person.name, state.person.email].filter(Boolean).join(" · ") || t("members.unnamed")}</p>
        <p className="text-muted-foreground">{t(state.person.linked ? "sso.return.person_linked" : state.person.creatable ? "sso.return.person_creatable" : "sso.return.person_unknown")}</p></div>}
      {state.step === "code" && <form onSubmit={submit} aria-label={t("challenge.title")} aria-busy={busy} className="grid gap-4">
        {error && <Alert variant="destructive" className="bg-destructive text-destructive-foreground"><AlertDescription>{error}</AlertDescription></Alert>}
        <div className="grid gap-2"><Label htmlFor="sso-otp">{t("challenge.label")}</Label>
          <Input id="sso-otp" autoFocus name="one-time-code" autoComplete="one-time-code" inputMode="numeric" className="min-h-12 text-center font-mono text-xl tracking-[0.4em]" value={code} onChange={e => setCode(digits(e.target.value))} required /></div>
        <Button type="submit" disabled={busy} className="min-h-12">{t(busy ? "auth:wait" : "lock.submit")}</Button>
      </form>}
      {(state.step === "error" || state.step === "tested" || state.step === "linked") && <Button asChild variant={state.step === "error" ? "outline" : "default"} className="h-auto min-h-12 w-full whitespace-normal py-3">
        <Link to={settings || account ? back : "/login"}>{t(settings ? "sso.return.to_settings" : account ? "sso.return.to_account" : "common:password.back_to_sign_in")}</Link></Button>}
    </CardContent>
  </Card></AuthShell>;
}
