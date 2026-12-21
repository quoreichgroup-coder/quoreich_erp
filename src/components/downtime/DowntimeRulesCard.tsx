import { useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { downtimeMasterRequest } from "@/api/downtime";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { downtimeMasterKey, useDowntimeMaster } from "@/hooks/use-downtime-master";
import { downtimeStopsKey } from "@/hooks/use-downtime-stops";
import type { DowntimeRules } from "@/lib/downtime-master";

/** Règles de calcul de la société. Saisie des arrêts (V433) et indicateurs provisoires (V434). */
export function DowntimeRulesCard({ tenant, canEdit }: { tenant: string; canEdit: boolean }) {
  const { t } = useTranslation("downtime");
  const master = useDowntimeMaster(tenant);
  if (master.isPending) return <p role="status">{t("loading")}</p>;
  if (master.isError) return <div role="alert" className="space-y-2"><p>{master.error.message}</p>
    <Button variant="outline" onClick={() => void master.refetch()}>{t("retry")}</Button></div>;
  return <Card><CardHeader><CardTitle>{t("rules.title")}</CardTitle></CardHeader>
    <CardContent><RulesForm key={master.data.settings.version} tenant={tenant} canEdit={canEdit} rules={master.data.settings} /></CardContent></Card>;
}

function RulesForm({ tenant, canEdit, rules }: { tenant: string; canEdit: boolean; rules: DowntimeRules }) {
  const { t } = useTranslation("downtime");
  const queryClient = useQueryClient();
  const [form, setForm] = useState({ ...rules, minor_stop_minutes: String(rules.minor_stop_minutes), check_grace_minutes: String(rules.check_grace_minutes), late_entry_hours: String(rules.late_entry_hours ?? "") });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true); setError("");
    try {
      await downtimeMasterRequest(tenant, "save_settings", form);
      await Promise.all([downtimeMasterKey(tenant), downtimeStopsKey(tenant)].map((queryKey) => queryClient.invalidateQueries({ queryKey })));
    } catch (refusal) {
      setError(refusal instanceof Error ? refusal.message : t("actionFailed"));
    } finally { setBusy(false); }
  }
  const check = (name: "include_minor_stops" | "exclude_scheduled" | "reason_required") => <label className="flex min-h-10 items-center gap-2 text-sm">
    <input type="checkbox" checked={form[name]} onChange={(event) => setForm({ ...form, [name]: event.target.checked })} />{t(`rules.${name}`)}</label>;

  return <form onSubmit={(event) => void save(event)}><fieldset disabled={!canEdit || busy} className="grid gap-4 sm:grid-cols-2">
    <p className="text-sm text-muted-foreground sm:col-span-2">{t("rules.help")}</p>
    <div><Label htmlFor="dt-r-minor">{t("rules.minor_stop_minutes")}</Label>
      <Input id="dt-r-minor" type="number" min={0} max={240} required value={form.minor_stop_minutes} onChange={(event) => setForm({ ...form, minor_stop_minutes: event.target.value })} /></div>
    <div><Label htmlFor="dt-r-late">{t("rules.late_entry_hours")}</Label>
      <Input id="dt-r-late" type="number" min={1} max={8760} placeholder={t("rules.noLimit")} value={form.late_entry_hours} onChange={(event) => setForm({ ...form, late_entry_hours: event.target.value })} /></div>
    <div><Label htmlFor="dt-r-grace">{t("rules.check_grace_minutes")}</Label>
      <Input id="dt-r-grace" type="number" min={0} max={240} required value={form.check_grace_minutes} onChange={(event) => setForm({ ...form, check_grace_minutes: event.target.value })} />
      <p className="text-xs text-muted-foreground">{t("rules.graceHelp")}</p></div>
    <div><Label htmlFor="dt-r-line">{t("rules.line_rule")}</Label>
      <select id="dt-r-line" className="h-10 w-full min-w-0 rounded-md border bg-background px-3 text-sm" value={form.line_rule} onChange={(event) => setForm({ ...form, line_rule: event.target.value as DowntimeRules["line_rule"] })}>
        <option value="any_bottleneck">{t("rules.any_bottleneck")}</option><option value="all_bottlenecks">{t("rules.all_bottlenecks")}</option></select></div>
    <div>{check("include_minor_stops")}{check("exclude_scheduled")}{check("reason_required")}</div>
    {error && <p role="alert" className="text-sm text-destructive sm:col-span-2">{error}</p>}
    <div className="sm:col-span-2">{canEdit ? <Button type="submit">{t("master.save")}</Button> : <p className="text-sm text-muted-foreground">{t("rules.readOnly")}</p>}</div>
  </fieldset></form>;
}
