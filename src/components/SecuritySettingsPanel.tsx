import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useOptionalAuth } from "@/contexts/AuthContext";
import { useMyAccess } from "@/hooks/use-my-access";
import { EnterpriseLoginPanel } from "@/components/EnterpriseLoginPanel";
import { SsoPanel } from "@/components/SsoPanel";
import { SecurityLogPanel } from "@/components/SecurityLogPanel";
import { isApiEnabled } from "@/api/client";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { appConfirm, appPrompt } from "@/lib/app-dialogs";
import { formatDate, formatDateTime } from "@/lib/locale-format";
import { setPasskeyPolicy } from "@/lib/passkey";
import { reactivateMember, resetMemberMfa, securitySettings, setIdleTimeout, setMfaPolicy, setSecurityAlerts, signOutMember, suspendMember, type MfaPolicy } from "@/lib/mfa";

const POLICIES: MfaPolicy[] = ["privileged", "everyone", "off"];

const DELAYS = [5, 15, 30, 60, 120, 240, 480];

/** Sécurité des accès de la société : second facteur, inactivité, membres, journal. */
export function SecuritySettingsPanel() {
  const { t } = useTranslation(["security", "common"]);
  const { data: access } = useMyAccess();
  const me = useOptionalAuth()?.user?.id;
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const canSet = access?.permissions.includes("security.settings") ?? false;
  const canManage = access?.permissions.includes("security.manage_members") ?? false;
  const canAudit = access?.permissions.includes("security.audit") ?? false;
  const canConnect = access?.permissions.includes("security.enterprise_login") ?? false;
  const isAdmin = access?.roles.includes("admin") ?? false;
  const query = useQuery({ queryKey: ["security-settings", me], queryFn: securitySettings, retry: false, enabled: canSet || canManage || isAdmin });

  const run = async (action: () => Promise<unknown>, success: string) => {
    setBusy(true);
    try { await action(); toast.success(success); await Promise.all(["security-settings", "security-log", "profile"].map(key => queryClient.invalidateQueries({ queryKey: [key] }))); }
    catch (e) { toast.error(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };
  const choose = async (policy: MfaPolicy) => {
    if (policy === "off" && !await appConfirm(t("policy.off_confirm"))) return;
    await run(() => setMfaPolicy(policy), t("policy.saved"));
  };
  const reset = async (id: string, name: string) => {
    if (await appConfirm(t("members.reset_confirm", { name }))) await run(() => resetMemberMfa(id), t("members.reset_done", { name }));
  };

  const passkeys = async (on: boolean) => {
    if (!on && !await appConfirm(t("passkey.policy_off_confirm"))) return;
    await run(() => setPasskeyPolicy(on), t("policy.saved"));
  };
  const delay = async (value: string) => {
    if (value === "never" && !await appConfirm(t("inactivity.never_confirm"))) return;
    await run(() => setIdleTimeout(value === "never" ? null : Number(value)), t("inactivity.saved"));
  };
  const suspend = async (id: string, name: string) => {
    const reason = (await appPrompt(t("members.suspend_reason", { name })))?.trim();
    if (reason) await run(() => suspendMember(id, reason), t("members.suspend_done", { name }));
  };
  const reactivate = async (id: string, name: string) => {
    if (await appConfirm(t("members.reactivate_confirm", { name }))) await run(() => reactivateMember(id), t("members.reactivate_done", { name }));
  };
  const disconnect = async (id: string, name: string) => {
    if (await appConfirm(t("members.sign_out_confirm", { name }))) await run(() => signOutMember(id), t("members.sign_out_done", { name }));
  };

  // Un annuaire interne n'est joignable que par l'installation sur site.
  const connections = canConnect && <><SsoPanel isAdmin={isAdmin} />{isApiEnabled() && <EnterpriseLoginPanel isAdmin={isAdmin} />}</>;
  if (!access) return <p role="status" className="text-sm text-muted-foreground">{t("common:actions.loading_page")}</p>;
  // Un auditeur lit le journal sans voir ni changer les réglages.
  if (!canSet && !canManage && !isAdmin) return canAudit || canConnect ? <div className="space-y-6">{connections}{canAudit && <SecurityLogPanel members={[]} />}</div> : <p className="text-sm">{t("policy.unavailable")}</p>;
  if (query.isPending) return <p role="status" className="text-sm text-muted-foreground">{t("common:actions.loading_page")}</p>;
  if (!query.data) return <div role="alert" className="space-y-2 text-sm"><p>{t("policy.unavailable")}</p><Button variant="outline" onClick={() => void query.refetch()}>{t("common:actions.retry")}</Button></div>;
  const { mfa_policy: policy, members, enabled, idle_minutes: idle, alerts_enabled: alerts } = query.data;
  const delays = idle && !DELAYS.includes(idle) ? [...DELAYS, idle].sort((a, b) => a - b) : DELAYS;
  const nameOf = (m: { full_name: string | null }) => m.full_name || t("members.unnamed");
  return <div className="space-y-6">
    <Card><CardHeader><h2 className="text-lg font-semibold">{t("policy.title")}</h2><CardDescription>{t("policy.description")}</CardDescription></CardHeader><CardContent>
      {!enabled && <p role="note" className="mb-4 text-sm font-medium">{t("policy.disabled_here")}</p>}
      <RadioGroup value={policy} onValueChange={v => void choose(v as MfaPolicy)} disabled={!canSet || busy} aria-label={t("policy.title")} className="gap-4">
        {POLICIES.map(p => <div key={p} className="flex items-start gap-3"><RadioGroupItem value={p} id={`mfa-${p}`} className="mt-1" />
          <div><Label htmlFor={`mfa-${p}`} className="text-sm font-medium">{t(`policy.${p}`)}</Label><p className="text-xs leading-relaxed text-muted-foreground">{t(`policy.${p}_help`)}</p></div></div>)}
      </RadioGroup>
      {query.data.passkeys_enabled !== undefined && <div className="mt-6 flex items-start gap-3"><Switch id="passkeys-enabled" checked={query.data.passkeys_enabled} disabled={!canSet || busy} aria-describedby="passkeys-enabled-help" onCheckedChange={v => void passkeys(v)} />
        <div><Label htmlFor="passkeys-enabled" className="text-sm font-medium">{t("passkey.policy")}</Label><p id="passkeys-enabled-help" className="text-xs leading-relaxed text-muted-foreground">{t("passkey.policy_help")}</p></div></div>}
    </CardContent></Card>
    <Card><CardHeader><h2 className="text-lg font-semibold">{t("inactivity.title")}</h2><CardDescription>{t("inactivity.description")}</CardDescription></CardHeader><CardContent className="grid gap-5">
      <div className="grid gap-1"><Label htmlFor="idle-delay">{t("inactivity.delay")}</Label>
        <Select value={idle === null ? "never" : String(idle)} onValueChange={v => void delay(v)} disabled={!canSet || busy}>
          <SelectTrigger id="idle-delay" className="w-52"><SelectValue /></SelectTrigger>
          <SelectContent>{delays.map(m => <SelectItem key={m} value={String(m)}>{t("inactivity.minutes", { count: m })}</SelectItem>)}<SelectItem value="never">{t("inactivity.never")}</SelectItem></SelectContent></Select></div>
      <div className="flex items-start gap-3"><Switch id="security-alerts" checked={alerts} disabled={!canSet || busy} aria-describedby="security-alerts-help" onCheckedChange={v => void run(() => setSecurityAlerts(v), t("inactivity.saved"))} />
        <div><Label htmlFor="security-alerts" className="text-sm font-medium">{t("inactivity.alerts")}</Label><p id="security-alerts-help" className="text-xs leading-relaxed text-muted-foreground">{t("inactivity.alerts_help")}</p></div></div>
    </CardContent></Card>
    <Card><CardHeader><h2 className="text-lg font-semibold">{t("members.title")}</h2><CardDescription>{t("members.description")}</CardDescription></CardHeader><CardContent className="overflow-x-auto">
      <Table aria-label={t("members.title")}><TableHeader><TableRow><TableHead>{t("members.name")}</TableHead><TableHead>{t("members.access")}</TableHead><TableHead>{t("members.state")}</TableHead><TableHead><span className="sr-only">{t("members.actions")}</span></TableHead></TableRow></TableHeader>
        <TableBody>{members.map(m => {
          const name = nameOf(m);
          const other = m.user_id !== me;
          return <TableRow key={m.user_id}><TableCell>{name}</TableCell>
            <TableCell>{m.suspended_at ? <span className="text-sm text-destructive">{t("members.suspended", { date: formatDate(m.suspended_at), reason: m.suspended_reason })}</span>
              : <><p className="text-sm">{t("members.active")}</p><p className="text-xs text-muted-foreground">{t("members.devices", { count: m.devices })}{m.last_at && `, ${t("members.last", { date: formatDateTime(m.last_at) })}`}</p></>}</TableCell>
            <TableCell><Badge variant={m.enrolled ? "default" : m.required ? "destructive" : "outline"}>{t(m.enrolled ? "members.on" : m.required ? "members.missing" : "members.off")}</Badge>{Boolean(m.passkeys) && <p className="mt-1 text-xs text-muted-foreground">{t("passkey.count", { count: m.passkeys })}</p>}</TableCell>
            <TableCell><div className="flex flex-wrap justify-end gap-2">
              {canManage && other && m.suspended_at && <Button variant="outline" size="sm" className="min-h-9" disabled={busy} aria-label={t("members.reactivate_for", { name })} onClick={() => void reactivate(m.user_id, name)}>{t("members.reactivate")}</Button>}
              {canManage && other && !m.suspended_at && m.devices > 0 && <Button variant="outline" size="sm" className="min-h-9" disabled={busy} aria-label={t("members.sign_out_for", { name })} onClick={() => void disconnect(m.user_id, name)}>{t("members.sign_out")}</Button>}
              {canManage && other && !m.suspended_at && <Button variant="outline" size="sm" className="min-h-9" disabled={busy} aria-label={t("members.suspend_for", { name })} onClick={() => void suspend(m.user_id, name)}>{t("members.suspend")}</Button>}
              {isAdmin && (m.enrolled || Boolean(m.passkeys)) && other &&
              <Button variant="outline" size="sm" className="min-h-9" disabled={busy} aria-label={t("members.reset_for", { name })} onClick={() => void reset(m.user_id, name)}>{t("members.reset")}</Button>}</div></TableCell></TableRow>;
        })}</TableBody></Table>
    </CardContent></Card>
    {connections}
    {canAudit && <SecurityLogPanel members={members.map(m => ({ user_id: m.user_id, name: nameOf(m) }))} />}
  </div>;
}
