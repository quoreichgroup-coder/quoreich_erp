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
import { appConfirm } from "@/lib/app-dialogs";
import { resetMemberMfa, securitySettings, setMfaPolicy, type MfaPolicy } from "@/lib/mfa";

const POLICIES: MfaPolicy[] = ["privileged", "everyone", "off"];

/** Règle de double authentification de la société, et état de chaque membre. */
export function SecuritySettingsPanel() {
  const { t } = useTranslation(["security", "common"]);
  const { data: access } = useMyAccess();
  const me = useOptionalAuth()?.user?.id;
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: ["security-settings", me], queryFn: securitySettings, retry: false });
  const [busy, setBusy] = useState(false);
  const canSet = access?.permissions.includes("security.settings") ?? false;
  const isAdmin = access?.roles.includes("admin") ?? false;

  const run = async (action: () => Promise<unknown>, success: string) => {
    setBusy(true);
    try { await action(); toast.success(success); await queryClient.invalidateQueries({ queryKey: ["security-settings"] }); }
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

  if (query.isPending) return <p role="status" className="text-sm text-muted-foreground">{t("common:actions.loading_page")}</p>;
  if (!query.data) return <div role="alert" className="space-y-2 text-sm"><p>{t("policy.unavailable")}</p><Button variant="outline" onClick={() => void query.refetch()}>{t("common:actions.retry")}</Button></div>;
  const { mfa_policy: policy, members, enabled } = query.data;
  return <div className="space-y-6">
    <Card><CardHeader><h2 className="text-lg font-semibold">{t("policy.title")}</h2><CardDescription>{t("policy.description")}</CardDescription></CardHeader><CardContent>
      {!enabled && <p role="note" className="mb-4 text-sm font-medium">{t("policy.disabled_here")}</p>}
      <RadioGroup value={policy} onValueChange={v => void choose(v as MfaPolicy)} disabled={!canSet || busy} aria-label={t("policy.title")} className="gap-4">
        {POLICIES.map(p => <div key={p} className="flex items-start gap-3"><RadioGroupItem value={p} id={`mfa-${p}`} className="mt-1" />
          <div><Label htmlFor={`mfa-${p}`} className="text-sm font-medium">{t(`policy.${p}`)}</Label><p className="text-xs leading-relaxed text-muted-foreground">{t(`policy.${p}_help`)}</p></div></div>)}
      </RadioGroup>
    </CardContent></Card>
    <Card><CardHeader><h2 className="text-lg font-semibold">{t("members.title")}</h2><CardDescription>{t("members.description")}</CardDescription></CardHeader><CardContent className="overflow-x-auto">
      <Table><TableHeader><TableRow><TableHead>{t("members.name")}</TableHead><TableHead>{t("members.state")}</TableHead><TableHead><span className="sr-only">{t("members.actions")}</span></TableHead></TableRow></TableHeader>
        <TableBody>{members.map(m => {
          const name = m.full_name || t("members.unnamed");
          return <TableRow key={m.user_id}><TableCell>{name}</TableCell>
            <TableCell><Badge variant={m.enrolled ? "default" : m.required ? "destructive" : "outline"}>{t(m.enrolled ? "members.on" : m.required ? "members.missing" : "members.off")}</Badge></TableCell>
            <TableCell className="text-right">{isAdmin && m.enrolled && m.user_id !== me &&
              <Button variant="outline" size="sm" className="min-h-9" disabled={busy} aria-label={t("members.reset_for", { name })} onClick={() => void reset(m.user_id, name)}>{t("members.reset")}</Button>}</TableCell></TableRow>;
        })}</TableBody></Table>
    </CardContent></Card>
  </div>;
}
