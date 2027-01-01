import { useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { DirectoryPeople } from "@/components/DirectoryPeople";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PasswordInput } from "@/components/PasswordInput";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useAuthorizations } from "@/hooks/use-authorizations";
import { appConfirm, appPrompt } from "@/lib/app-dialogs";
import {
  createDirectory, deleteConnection, directoryHosts, directoryRealms, enableConnection, enterpriseConnections, enterpriseMembers, ID_ATTRIBUTES, LDAP_EXAMPLES, LDAP_PRESETS, releaseMember, saveDirectory, saveRealm,
  serverList, testDirectory, type DirectoryTest, type EnterpriseConnection,
} from "@/lib/directory";
import { formatDateTime } from "@/lib/locale-format";

type Open = { kind: "settings" | "members" | "people"; connection: EnterpriseConnection } | null;
const text = (e: unknown) => e instanceof Error ? e.message : String(e);

/** Annuaire de l'entreprise : réglage, essai, activation, membres rattachés. */
export function EnterpriseLoginPanel({ isAdmin = true }: { isAdmin?: boolean }) {
  const { t } = useTranslation(["security", "common"]);
  const queryClient = useQueryClient();
  const connections = useQuery({ queryKey: ["enterprise-connections"], queryFn: enterpriseConnections, retry: false });
  const hosts = useQuery({ queryKey: ["directory-hosts"], queryFn: directoryHosts, retry: false });
  const realms = useQuery({ queryKey: ["directory-realms"], queryFn: directoryRealms, retry: false }).data ?? [];
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<Open>(null);
  const refresh = () => Promise.all(["enterprise-connections", "security-log"].map(key => queryClient.invalidateQueries({ queryKey: [key] })));
  const run = async (work: () => Promise<unknown>, success?: string) => {
    setBusy(true);
    try { await work(); if (success) toast.success(success); await refresh(); }
    catch (e) { toast.error(text(e)); }
    finally { setBusy(false); }
  };
  const create = async () => {
    const label = (await appPrompt(t("directory.label_prompt")))?.trim();
    if (label) await run(() => createDirectory(label), t("directory.created"));
  };
  const toggle = async (c: EnterpriseConnection) => {
    if (c.enabled && !await appConfirm(t("directory.disable_confirm", { label: c.label }))) return;
    await run(() => enableConnection(c.id, !c.enabled), t(c.enabled ? "directory.disabled" : "directory.enabled"));
  };
  const remove = async (c: EnterpriseConnection) => {
    if (await appConfirm(t("directory.delete_confirm", { label: c.label }))) await run(() => deleteConnection(c.id), t("directory.deleted"));
  };
  const rows = (connections.data ?? []).filter(c => c.kind === "ldap");
  const allowed = hosts.data ?? [];

  return <Card><CardHeader><h2 className="text-lg font-semibold">{t("directory.title")}</h2><CardDescription>{t("directory.description")}</CardDescription></CardHeader>
    <CardContent className="grid gap-4">
      {connections.isError && <div role="alert" className="space-y-2 text-sm"><p>{t("directory.unavailable")}</p><Button variant="outline" onClick={() => void connections.refetch()}>{t("common:actions.retry")}</Button></div>}
      {hosts.isSuccess && !allowed.length && <p role="note" className="text-sm font-medium">{t("directory.no_host")}</p>}
      {connections.isPending && <p role="status" className="text-sm text-muted-foreground">{t("common:actions.loading_page")}</p>}
      {connections.isSuccess && !rows.length && <p className="text-sm text-muted-foreground">{t("directory.empty")}</p>}
      {rows.map(c => <section key={c.id} aria-label={c.label} className="grid gap-3 rounded-md border border-border p-4">
        <div className="flex flex-wrap items-center gap-2"><h3 className="break-words font-medium">{c.label}</h3>
          <Badge variant={c.enabled ? "default" : "outline"}>{t(c.enabled ? "directory.on" : "directory.off")}</Badge>
          <span className="text-sm text-muted-foreground">{t("directory.members", { count: c.members })}</span></div>
        {!c.enabled && <p className="text-sm text-muted-foreground">{t(!c.ldap ? "directory.to_fill" : c.tested ? "directory.ready" : "directory.to_test")}</p>}
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" className="min-h-9" disabled={busy || !allowed.length} onClick={() => setOpen({ kind: "settings", connection: c })}>{t("directory.settings")}</Button>
          {(c.enabled || c.tested) && <Button variant={c.enabled ? "outline" : "default"} size="sm" className="min-h-9" disabled={busy} onClick={() => void toggle(c)}>{t(c.enabled ? "directory.disable" : "directory.enable")}</Button>}
          {isAdmin && c.enabled && <Button size="sm" className="min-h-9" disabled={busy} onClick={() => setOpen({ kind: "people", connection: c })}>{t("directory.associate")}</Button>}
          {c.members > 0 ? <Button variant="outline" size="sm" className="min-h-9" disabled={busy} onClick={() => setOpen({ kind: "members", connection: c })}>{t("directory.see_members")}</Button>
            : !c.enabled && <Button variant="outline" size="sm" className="min-h-9" disabled={busy} onClick={() => void remove(c)}>{t("directory.delete")}</Button>}
        </div>
        {c.ldap && (realms.length > 0 || c.kerberos_realm) ? <div className="flex items-start gap-3 border-t border-border pt-3">
          <Switch id={`realm-${c.id}`} checked={Boolean(c.kerberos_realm)} disabled={busy} aria-describedby={`realm-help-${c.id}`} onCheckedChange={v => void run(() => saveRealm(c.id, v ? realms[0] : null), t("directory.saved"))} />
          <div className="grid gap-1"><Label htmlFor={`realm-${c.id}`}>{t("directory.session")}</Label><p id={`realm-help-${c.id}`} className="text-xs leading-relaxed text-muted-foreground">{t("directory.session_help")}</p>
            {c.kerberos_realm && realms.length > 1 && <Select value={c.kerberos_realm} disabled={busy} onValueChange={v => void run(() => saveRealm(c.id, v), t("directory.saved"))}>
              <SelectTrigger aria-label={t("directory.realm")} className="w-64"><SelectValue /></SelectTrigger><SelectContent>{realms.map(r => <SelectItem key={r} value={r}>{r}</SelectItem>)}</SelectContent></Select>}
            {c.kerberos_realm && realms.length <= 1 && <p className="text-xs text-muted-foreground">{t("directory.realm")} : {c.kerberos_realm}</p>}</div></div>
          : c.enabled && <p className="border-t border-border pt-3 text-xs leading-relaxed text-muted-foreground">{t("directory.session_missing")}</p>}
      </section>)}
      {connections.isSuccess && <div><Button variant="outline" disabled={busy || !allowed.length} onClick={() => void create()}>{t("directory.add")}</Button></div>}
    </CardContent>
    <Dialog open={open !== null} onOpenChange={o => { if (!o) setOpen(null); }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader><DialogTitle>{open?.connection.label}</DialogTitle><DialogDescription>{t(open?.kind === "members" ? "directory.members_help" : open?.kind === "people" ? "directory.people_help" : "directory.settings_help")}</DialogDescription></DialogHeader>
        {open?.kind === "settings" && <SettingsForm connection={open.connection} hosts={allowed} isAdmin={isAdmin} onChange={refresh} />}
        {open?.kind === "people" && <DirectoryPeople connection={open.connection} onChange={refresh} />}
        {open?.kind === "members" && <Members connection={open.connection} isAdmin={isAdmin} onChange={refresh} />}
      </DialogContent>
    </Dialog>
  </Card>;
}

function SettingsForm({ connection, hosts, isAdmin, onChange }: { connection: EnterpriseConnection; hosts: string[]; isAdmin: boolean; onChange: () => Promise<unknown> }) {
  const { t } = useTranslation(["security", "common"]);
  const saved = connection.ldap;
  const roles = useAuthorizations().data?.roles.filter(r => r.code !== "admin" && !r.needsReview) ?? [];
  const [f, setF] = useState({
    servers: saved?.servers.join("\n") ?? "", base_dn: saved?.base_dn ?? "", bind_dn: saved?.bind_dn ?? "", bind_secret: "",
    user_filter: saved?.user_filter ?? LDAP_PRESETS.ad.user_filter, id_attribute: saved?.id_attribute ?? LDAP_PRESETS.ad.id_attribute,
    required_group: saved?.required_group ?? "", ca_certificate: saved?.ca_certificate ?? "", auto_create: saved?.auto_create ?? false, default_role_id: saved?.default_role_id ?? "",
  });
  const [identifier, setIdentifier] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<DirectoryTest | null>(null);
  const set = (key: keyof typeof f) => (e: { target: { value: string } }) => setF(v => ({ ...v, [key]: e.target.value }));
  const preset = f.user_filter === LDAP_PRESETS.ad.user_filter && f.id_attribute === LDAP_PRESETS.ad.id_attribute ? "ad"
    : f.user_filter === LDAP_PRESETS.other.user_filter && f.id_attribute === LDAP_PRESETS.other.id_attribute ? "other" : "custom";

  // Enregistrer puis essayer : l'essai porte toujours sur ce qui est enregistré.
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (connection.enabled && !await appConfirm(t("directory.save_enabled_confirm"))) return;
    setBusy(true);
    setResult(null);
    try {
      const { bind_secret, ...settings } = f;
      await saveDirectory(connection.id, {
        ...settings, servers: serverList(f.servers), required_group: f.required_group.trim() || null, ca_certificate: f.ca_certificate.trim() || null,
        default_role_id: f.default_role_id || null, ...(bind_secret ? { bind_secret } : {}),
      });
      setF(v => ({ ...v, bind_secret: "" }));
      setResult(await testDirectory(connection.id, identifier.trim() || undefined));
      await onChange();
    } catch (e) { toast.error(text(e)); await onChange(); }
    finally { setBusy(false); }
  }

  return <form onSubmit={submit} aria-label={t("directory.settings")} aria-busy={busy}><fieldset disabled={busy} className="grid min-w-0 gap-4">
    <div className="grid gap-1"><Label htmlFor="ldap-servers">{t("directory.servers")}</Label>
      <Textarea id="ldap-servers" rows={2} spellCheck={false} placeholder={`ldaps://${hosts[0] ?? "serveur"}:636`} aria-describedby="ldap-servers-help" value={f.servers} onChange={set("servers")} required />
      <p id="ldap-servers-help" className="text-xs text-muted-foreground">{t("directory.servers_help", { hosts: hosts.join(", ") })}</p></div>
    <div className="grid gap-1"><Label htmlFor="ldap-base">{t("directory.base")}</Label><Input id="ldap-base" spellCheck={false} placeholder={LDAP_EXAMPLES.base} value={f.base_dn} onChange={set("base_dn")} required /></div>
    <div className="grid gap-4 sm:grid-cols-2">
      <div className="grid content-start gap-1"><Label htmlFor="ldap-reader">{t("directory.reader")}</Label><Input id="ldap-reader" autoComplete="off" spellCheck={false} aria-describedby="ldap-reader-help" value={f.bind_dn} onChange={set("bind_dn")} required />
        <p id="ldap-reader-help" className="text-xs text-muted-foreground">{t("directory.reader_help")}</p></div>
      <div className="grid content-start gap-1"><Label htmlFor="ldap-secret">{t("directory.secret")}</Label><PasswordInput id="ldap-secret" autoComplete="off" aria-describedby="ldap-secret-help" value={f.bind_secret} onChange={set("bind_secret")} required={!saved} />
        {saved && <p id="ldap-secret-help" className="text-xs text-muted-foreground">{t("directory.secret_help")}</p>}</div></div>
    <div className="grid gap-1"><Label htmlFor="ldap-type">{t("directory.type")}</Label>
      <Select value={preset} onValueChange={v => { if (v === "ad" || v === "other") setF(x => ({ ...x, ...LDAP_PRESETS[v] })); }}>
        <SelectTrigger id="ldap-type"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="ad">{LDAP_EXAMPLES.ad}</SelectItem><SelectItem value="other">{t("directory.type_other")}</SelectItem>
          {preset === "custom" && <SelectItem value="custom">{t("directory.type_custom")}</SelectItem>}</SelectContent></Select></div>
    <div className="grid gap-1"><Label htmlFor="ldap-group">{t("directory.group")}</Label><Input id="ldap-group" spellCheck={false} placeholder={LDAP_EXAMPLES.group} aria-describedby="ldap-group-help" value={f.required_group} onChange={set("required_group")} />
      <p id="ldap-group-help" className="text-xs text-muted-foreground">{t("directory.group_help")}</p></div>
    <div className="flex items-start gap-3"><Switch id="ldap-create" checked={f.auto_create} disabled={!isAdmin} aria-describedby="ldap-create-help" onCheckedChange={v => setF(x => ({ ...x, auto_create: v }))} />
      <div><Label htmlFor="ldap-create">{t("directory.auto_create")}</Label><p id="ldap-create-help" className="text-xs leading-relaxed text-muted-foreground">{t("directory.auto_create_help")}</p></div></div>
    {f.auto_create && <div className="grid gap-1"><Label htmlFor="ldap-role">{t("directory.role")}</Label>
      <Select value={f.default_role_id} disabled={!isAdmin} onValueChange={v => setF(x => ({ ...x, default_role_id: v }))}><SelectTrigger id="ldap-role"><SelectValue placeholder={t("directory.role_choose")} /></SelectTrigger>
        <SelectContent>{roles.map(r => <SelectItem key={r.id} value={r.id}>{r.name}</SelectItem>)}</SelectContent></Select></div>}
    <details className="rounded-md border border-border p-3"><summary className="cursor-pointer text-sm font-medium">{t("directory.advanced")}</summary><div className="mt-3 grid gap-4">
      <div className="grid gap-1"><Label htmlFor="ldap-filter">{t("directory.filter")}</Label><Textarea id="ldap-filter" rows={3} spellCheck={false} className="font-mono text-xs" value={f.user_filter} onChange={set("user_filter")} required /></div>
      <div className="grid gap-1"><Label htmlFor="ldap-id">{t("directory.id_attribute")}</Label><Select value={f.id_attribute} onValueChange={v => setF(x => ({ ...x, id_attribute: v }))}><SelectTrigger id="ldap-id"><SelectValue /></SelectTrigger>
        <SelectContent>{ID_ATTRIBUTES.map(a => <SelectItem key={a} value={a}>{a}</SelectItem>)}</SelectContent></Select></div>
      <div className="grid gap-1"><Label htmlFor="ldap-ca">{t("directory.certificate")}</Label><Textarea id="ldap-ca" rows={4} spellCheck={false} className="font-mono text-xs" placeholder={LDAP_EXAMPLES.certificate} aria-describedby="ldap-ca-help" value={f.ca_certificate} onChange={set("ca_certificate")} />
        <p id="ldap-ca-help" className="text-xs text-muted-foreground">{t("directory.certificate_help")}</p></div></div></details>
    <div className="grid gap-1"><Label htmlFor="ldap-try">{t("directory.try_with")}</Label><Input id="ldap-try" autoComplete="off" spellCheck={false} aria-describedby="ldap-try-help" value={identifier} onChange={e => setIdentifier(e.target.value)} />
      <p id="ldap-try-help" className="text-xs text-muted-foreground">{t("directory.try_help")}</p></div>
    <div aria-live="polite" className="text-sm">{result && <p className={result.ok ? "" : "text-destructive"}>{result.ok ? t("directory.test_ok") : t(`directory.reasons.${result.reason ?? "server"}`)}
      {result.ok && result.person !== undefined && ` ${result.person === null ? t("directory.person_missing")
        : t(result.person.active ? "directory.person_ok" : "directory.person_refused", { name: result.person.name ?? identifier, email: result.person.email ?? "—" })}`}</p>}</div>
    <Button type="submit" className="justify-self-start">{t(busy ? "directory.testing" : "directory.save_test")}</Button>
  </fieldset></form>;
}

/** Membres rattachés à un annuaire ou à un fournisseur. */
export function Members({ connection, isAdmin, onChange }: { connection: EnterpriseConnection; isAdmin: boolean; onChange: () => Promise<unknown> }) {
  const { t } = useTranslation(["security", "common"]);
  const members = useQuery({ queryKey: ["enterprise-connections", connection.id, "members"], queryFn: () => enterpriseMembers(connection.id), retry: false });
  const [given, setGiven] = useState<{ name: string; password: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const release = async (id: string, name: string) => {
    if (!await appConfirm(t(connection.kind === "ldap" ? "directory.release_confirm" : "sso.release_confirm", { name }))) return;
    setBusy(true);
    setGiven(null);
    try {
      const { password } = await releaseMember(connection.id, id);
      if (password) setGiven({ name, password }); else toast.success(t("directory.released", { name }));
      await onChange();
    } catch (e) { toast.error(text(e)); }
    finally { setBusy(false); }
  };
  if (members.isPending) return <p role="status" className="text-sm text-muted-foreground">{t("common:actions.loading_page")}</p>;
  if (members.isError) return <p role="alert" className="text-sm">{t("directory.unavailable")}</p>;
  return <div className="grid gap-3">
    {given && <div role="status" className="rounded-md border border-border bg-muted p-3 text-sm"><p>{t("directory.password_given", { name: given.name })}</p><p className="mt-1 select-all break-all font-mono text-base">{given.password}</p></div>}
    <ul className="divide-y divide-border">{members.data.map(m => {
      const name = m.full_name || t("members.unnamed");
      return <li key={m.user_id} className="flex flex-wrap items-center justify-between gap-2 py-2"><div><p className="text-sm font-medium">{name}</p>
        <p className={`text-xs ${m.blocked_at ? "text-destructive" : "text-muted-foreground"}`}>{m.blocked_at ? t("directory.blocked", { date: formatDateTime(m.blocked_at) })
          : connection.kind !== "ldap" ? t("sso.linked_on", { date: formatDateTime(m.linked_at) }) : m.checked_at ? t("directory.checked", { date: formatDateTime(m.checked_at) }) : t("directory.not_checked")}</p></div>
        {isAdmin && <Button variant="outline" size="sm" className="min-h-9" disabled={busy} aria-label={t("directory.release_for", { name })} onClick={() => void release(m.user_id, name)}>{t("directory.release")}</Button>}</li>;
    })}</ul></div>;
}
