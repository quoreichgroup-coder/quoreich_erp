import { useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Members } from "@/components/EnterpriseLoginPanel";
import { SamlFields } from "@/components/SamlFields";
import { PasswordInput } from "@/components/PasswordInput";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { useAuthorizations } from "@/hooks/use-authorizations";
import { appConfirm, appPrompt } from "@/lib/app-dialogs";
import { createConnection, deleteConnection, enableConnection, enterpriseConnections, type EnterpriseConnection } from "@/lib/directory";
import { formatDate } from "@/lib/locale-format";
import { samlDraft, samlSettings, saveSso, ssoErrorMessage, ssoSetup, testSso, type SsoSettings, type SsoSetup } from "@/lib/sso";

/** Noms de produits : identiques dans toutes les langues. */
const PROVIDERS = { microsoft: "Microsoft Entra ID (Microsoft 365)", google: "Google Workspace" } as const;
const HOURS = [4, 8, 12, 24, 72, 168, 720];
const entra = (issuer?: string) => issuer?.match(/[0-9a-f-]{36}/i)?.[0] ?? "";
/** Code lisible : ABCDE-12345. */
const readable = (code: string) => `${code.slice(0, 5)}-${code.slice(5)}`;
type Open = { kind: "settings" | "members"; connection: EnterpriseConnection } | null;

/** Certificat SAML à remplacer bientôt : passé ce jour, son fournisseur en utilisera un autre, que QERP refusera. */
const expiring = (until?: string | null) => Boolean(until) && new Date(until!).getTime() < Date.now() + 30 * 86_400_000;

/** Connexion avec le compte Microsoft, Google ou un autre fournisseur : réglage, essai, activation, code à remettre aux membres. */
export function SsoPanel({ isAdmin = true }: { isAdmin?: boolean }) {
  const { t } = useTranslation(["security", "common"]);
  const queryClient = useQueryClient();
  const connections = useQuery({ queryKey: ["enterprise-connections"], queryFn: enterpriseConnections, retry: false });
  const setup = useQuery({ queryKey: ["sso-setup"], queryFn: ssoSetup, retry: false });
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<Open>(null);
  const refresh = () => Promise.all(["enterprise-connections", "security-log"].map(key => queryClient.invalidateQueries({ queryKey: [key] })));
  const run = async (work: () => Promise<unknown>, success?: string) => {
    setBusy(true);
    try { await work(); if (success) toast.success(success); await refresh(); }
    catch (e) { toast.error(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };
  const create = async (kind: "oidc" | "saml") => {
    const label = (await appPrompt(t("sso.label_prompt")))?.trim();
    if (label) await run(() => createConnection(kind, label), t("sso.created"));
  };
  const toggle = async (c: EnterpriseConnection) => {
    if (!await appConfirm(t(c.enabled ? "sso.disable_confirm" : c.sso?.required_for_members ? "sso.enable_required" : "sso.enable_confirm", { label: c.label }))) return;
    await run(() => enableConnection(c.id, !c.enabled), t(c.enabled ? "sso.disabled" : "sso.enabled"));
  };
  const remove = async (c: EnterpriseConnection) => {
    if (await appConfirm(t("directory.delete_confirm", { label: c.label }))) await run(() => deleteConnection(c.id), t("sso.deleted"));
  };
  const attempt = async (c: EnterpriseConnection) => {
    setBusy(true);
    try { await testSso(c.id); } catch (e) { toast.error(ssoErrorMessage(e)); setBusy(false); }
  };
  const copy = async (code: string) => {
    try { await navigator.clipboard.writeText(`${window.location.origin}/login?entreprise=${readable(code)}`); toast.success(t("sso.copied")); }
    catch { toast.error(t("sso.copy_failed")); }
  };
  const rows = (connections.data ?? []).filter(c => c.kind === "oidc" || c.kind === "saml");
  const ready = setup.data?.available === true;

  return <Card><CardHeader><h2 className="text-lg font-semibold">{t("sso.title")}</h2><CardDescription>{t("sso.description")}</CardDescription></CardHeader>
    <CardContent className="grid gap-4">
      {connections.isError && <div role="alert" className="space-y-2 text-sm"><p>{t("directory.unavailable")}</p><Button variant="outline" onClick={() => void connections.refetch()}>{t("common:actions.retry")}</Button></div>}
      {(setup.isError || setup.data?.available === false) && <p role="note" className="text-sm font-medium">{setup.isError ? ssoErrorMessage(setup.error) : t("sso.errors.not_configured")}</p>}
      {connections.isPending && <p role="status" className="text-sm text-muted-foreground">{t("common:actions.loading_page")}</p>}
      {connections.isSuccess && !rows.length && <p className="text-sm text-muted-foreground">{t("sso.empty")}</p>}
      {rows.map(c => <section key={c.id} aria-label={c.label} className="grid gap-3 rounded-md border border-border p-4">
        <div className="flex flex-wrap items-center gap-2"><h3 className="break-words font-medium">{c.label}</h3>
          <Badge variant={c.enabled ? "default" : "outline"}>{t(c.enabled ? "directory.on" : "directory.off")}</Badge>
          <span className="text-sm text-muted-foreground">{t("directory.members", { count: c.members })}</span></div>
        {!c.enabled && <p className="text-sm text-muted-foreground">{t(!c.sso ? "directory.to_fill" : c.tested ? "sso.ready" : "directory.to_test")}</p>}
        {c.enabled && c.sso && <div className="flex flex-wrap items-center gap-3 text-sm"><span>{t("sso.code")} : <span className="select-all font-mono">{readable(c.sso.login_code)}</span></span>
          <Button variant="outline" size="sm" className="min-h-9" onClick={() => void copy(c.sso!.login_code)}>{t("sso.copy_link")}</Button></div>}
        {c.sso && expiring(c.sso.certificates_until) && <p role="note" className="text-sm font-medium">{t("sso.saml.expiring", { date: formatDate(c.sso.certificates_until!) })}</p>}
        {c.enabled && c.members === 0 && <p className="text-sm text-muted-foreground">{t("sso.next")}</p>}
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" className="min-h-9" disabled={busy || !ready} onClick={() => setOpen({ kind: "settings", connection: c })}>{t("directory.settings")}</Button>
          {c.sso && <Button variant={c.tested ? "outline" : "default"} size="sm" className="min-h-9" disabled={busy || !ready} onClick={() => void attempt(c)}>{t("sso.test")}</Button>}
          {(c.enabled || c.tested) && <Button variant={c.enabled ? "outline" : "default"} size="sm" className="min-h-9" disabled={busy} onClick={() => void toggle(c)}>{t(c.enabled ? "directory.disable" : "directory.enable")}</Button>}
          {c.members > 0 ? <Button variant="outline" size="sm" className="min-h-9" disabled={busy} onClick={() => setOpen({ kind: "members", connection: c })}>{t("directory.see_members")}</Button>
            : !c.enabled && <Button variant="outline" size="sm" className="min-h-9" disabled={busy} onClick={() => void remove(c)}>{t("directory.delete")}</Button>}
        </div>
      </section>)}
      {connections.isSuccess && <div className="flex flex-wrap gap-2"><Button variant="outline" disabled={busy || !ready} className="h-auto min-h-10 whitespace-normal py-2" onClick={() => void create("oidc")}>{t("sso.add")}</Button>
        {setup.data?.acs_uri && <Button variant="outline" disabled={busy || !ready} className="h-auto min-h-10 whitespace-normal py-2" onClick={() => void create("saml")}>{t("sso.saml.add")}</Button>}</div>}
    </CardContent>
    <Dialog open={open !== null} onOpenChange={o => { if (!o) setOpen(null); }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader><DialogTitle>{open?.connection.label}</DialogTitle><DialogDescription>{t(open?.kind === "members" ? "directory.members_help" : open?.connection.kind === "saml" ? "sso.saml.settings_help" : "sso.settings_help")}</DialogDescription></DialogHeader>
        {open?.kind === "settings" && setup.data && <SettingsForm connection={open.connection} setup={setup.data} isAdmin={isAdmin} onSaved={async () => { setOpen(null); await refresh(); }} />}
        {open?.kind === "members" && <Members connection={open.connection} isAdmin={isAdmin} onChange={refresh} />}
      </DialogContent>
    </Dialog>
  </Card>;
}

function SettingsForm({ connection, setup, isAdmin, onSaved }: { connection: EnterpriseConnection; setup: SsoSetup; isAdmin: boolean; onSaved: () => Promise<unknown> }) {
  const { t } = useTranslation(["security", "common"]);
  const saved = connection.sso;
  const saml = connection.kind === "saml";
  const [draft, setDraft] = useState(() => samlDraft(saved));
  const roles = useAuthorizations().data?.roles.filter(r => r.code !== "admin" && !r.needsReview) ?? [];
  const [f, setF] = useState({
    provider: saved?.provider ?? "microsoft" as SsoSettings["provider"], directory: entra(saved?.provider === "microsoft" ? saved.issuer : undefined), issuer: saved?.provider === "other" ? saved.issuer : setup.issuers[0] ?? "",
    client_id: saved?.client_id ?? "", client_secret: "", hosted_domain: saved?.hosted_domain ?? "", session_hours: saved ? saved.session_hours : 12,
    required_for_members: saved?.required_for_members ?? true, auto_create: saved?.auto_create ?? false, default_role_id: saved?.default_role_id ?? "",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (key: "directory" | "client_id" | "client_secret" | "hosted_domain") => (e: { target: { value: string } }) => setF(v => ({ ...v, [key]: e.target.value }));
  // Un fournisseur actif ne se change pas : ses membres y sont reconnus. Son secret, qui expire, se remplace.
  const frozen = connection.enabled || connection.members > 0;
  const hours = f.session_hours && !HOURS.includes(f.session_hours) ? [...HOURS, f.session_hours].sort((a, b) => a - b) : HOURS;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const { client_secret, directory, issuer, hosted_domain, ...rest } = f;
      const common = { session_hours: f.session_hours, required_for_members: f.required_for_members, auto_create: f.auto_create, default_role_id: f.default_role_id || null };
      if (saml) await saveSso(connection.id, { provider: "saml", client_id: null, hosted_domain: null, ...common, ...samlSettings(draft) });
      else await saveSso(connection.id, {
        ...rest, default_role_id: f.default_role_id || null, hosted_domain: f.provider === "google" ? hosted_domain.trim() : null,
        ...(f.provider === "microsoft" ? { directory: directory.trim() } : f.provider === "other" ? { issuer } : {}), ...(client_secret.trim() ? { client_secret: client_secret.trim() } : {}),
      });
      toast.success(t("sso.saved"));
      await onSaved();
    } catch (e) { setError(ssoErrorMessage(e)); setBusy(false); }
  }

  return <form onSubmit={submit} aria-label={t("directory.settings")} aria-busy={busy}><fieldset disabled={busy} className="grid min-w-0 gap-4">
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {saml ? <SamlFields draft={draft} onChange={setDraft} saved={saved} entity={setup.redirect_uri + connection.id} acs={(setup.acs_uri ?? "") + connection.id} frozen={frozen} isAdmin={isAdmin} /> : <>
    <div className="grid gap-1"><Label htmlFor="sso-provider">{t("sso.provider")}</Label>
      <Select value={f.provider} disabled={frozen} onValueChange={v => setF(x => ({ ...x, provider: v as SsoSettings["provider"] }))}><SelectTrigger id="sso-provider"><SelectValue /></SelectTrigger>
        <SelectContent><SelectItem value="microsoft">{PROVIDERS.microsoft}</SelectItem><SelectItem value="google">{PROVIDERS.google}</SelectItem>
          {(setup.issuers.length > 0 || f.provider === "other") && <SelectItem value="other">{t("sso.provider_other")}</SelectItem>}</SelectContent></Select>
      {frozen && <p className="text-xs text-muted-foreground">{t("sso.frozen")}</p>}</div>
    <div className="grid gap-1 rounded-md border border-border bg-muted p-3 text-sm"><p>{t("sso.redirect", { provider: f.provider === "microsoft" || f.provider === "google" ? PROVIDERS[f.provider] : t("sso.provider_other") })}</p><p className="select-all break-all font-mono text-xs">{setup.redirect_uri}{connection.id}</p></div>
    {f.provider === "microsoft" && <div className="grid gap-1"><Label htmlFor="sso-directory">{t("sso.directory")}</Label>
      <Input id="sso-directory" spellCheck={false} autoComplete="off" placeholder="00000000-0000-0000-0000-000000000000" aria-describedby="sso-directory-help" disabled={frozen} value={f.directory} onChange={set("directory")} required />
      <p id="sso-directory-help" className="text-xs text-muted-foreground">{t("sso.directory_help")}</p></div>}
    {f.provider === "google" && <div className="grid gap-1"><Label htmlFor="sso-domain">{t("sso.domain")}</Label>
      <Input id="sso-domain" spellCheck={false} autoComplete="off" placeholder="entreprise.com" aria-describedby="sso-domain-help" disabled={connection.enabled} value={f.hosted_domain} onChange={set("hosted_domain")} required />
      <p id="sso-domain-help" className="text-xs text-muted-foreground">{t("sso.domain_help")}</p></div>}
    {f.provider === "other" && <div className="grid gap-1"><Label htmlFor="sso-issuer">{t("sso.issuer")}</Label>
      <Select value={f.issuer} disabled={frozen} onValueChange={v => setF(x => ({ ...x, issuer: v }))}><SelectTrigger id="sso-issuer"><SelectValue /></SelectTrigger>
        <SelectContent>{[...new Set([...setup.issuers, f.issuer])].filter(Boolean).map(i => <SelectItem key={i} value={i}>{i}</SelectItem>)}</SelectContent></Select></div>}
    <div className="grid gap-4 sm:grid-cols-2">
      <div className="grid content-start gap-1"><Label htmlFor="sso-client">{t("sso.client")}</Label><Input id="sso-client" spellCheck={false} autoComplete="off" disabled={connection.enabled} value={f.client_id} onChange={set("client_id")} required /></div>
      <div className="grid content-start gap-1"><Label htmlFor="sso-secret">{t("sso.secret")}</Label><PasswordInput id="sso-secret" autoComplete="off" aria-describedby="sso-secret-help" value={f.client_secret} onChange={set("client_secret")} required={!saved} />
        <p id="sso-secret-help" className="text-xs text-muted-foreground">{t(saved ? "sso.secret_keep" : "sso.secret_help")}</p></div></div></>}
    <div className="grid gap-1"><Label htmlFor="sso-hours">{t("sso.hours")}</Label>
      <Select value={f.session_hours === null ? "never" : String(f.session_hours)} onValueChange={v => setF(x => ({ ...x, session_hours: v === "never" ? null : Number(v) }))}><SelectTrigger id="sso-hours" aria-describedby="sso-hours-help"><SelectValue /></SelectTrigger>
        <SelectContent>{hours.map(h => <SelectItem key={h} value={String(h)}>{h > 24 ? t("sso.days", { count: h / 24 }) : t("sso.hour", { count: h })}</SelectItem>)}<SelectItem value="never">{t("sso.no_limit")}</SelectItem></SelectContent></Select>
      <p id="sso-hours-help" className="text-xs leading-relaxed text-muted-foreground">{t("sso.hours_help")}</p></div>
    <div className="flex items-start gap-3"><Switch id="sso-required" checked={f.required_for_members} disabled={!isAdmin} aria-describedby="sso-required-help" onCheckedChange={v => setF(x => ({ ...x, required_for_members: v }))} />
      <div><Label htmlFor="sso-required">{t("sso.required")}</Label><p id="sso-required-help" className="text-xs leading-relaxed text-muted-foreground">{t("sso.required_help")}</p></div></div>
    <div className="flex items-start gap-3"><Switch id="sso-create" checked={f.auto_create} disabled={!isAdmin} aria-describedby="sso-create-help" onCheckedChange={v => setF(x => ({ ...x, auto_create: v }))} />
      <div><Label htmlFor="sso-create">{t("directory.auto_create")}</Label><p id="sso-create-help" className="text-xs leading-relaxed text-muted-foreground">{t("sso.auto_create_help")}</p></div></div>
    {f.auto_create && <div className="grid gap-1"><Label htmlFor="sso-role">{t("directory.role")}</Label>
      <Select value={f.default_role_id} disabled={!isAdmin} onValueChange={v => setF(x => ({ ...x, default_role_id: v }))}><SelectTrigger id="sso-role"><SelectValue placeholder={t("directory.role_choose")} /></SelectTrigger>
        <SelectContent>{roles.map(r => <SelectItem key={r.id} value={r.id}>{r.name}</SelectItem>)}</SelectContent></Select></div>}
    <Button type="submit" className="justify-self-start">{t(busy ? "sso.saving" : "sso.save")}</Button>
  </fieldset></form>;
}
