import { useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { downtimeMasterRequest } from "@/api/downtime";
import { FIELD, NOTE_LINK } from "@/components/downtime/common";
import { UnsavedZone, useUnsavedZone } from "@/components/maintenance/common/unsaved";
import { LoadError } from "@/components/maintenance/MaintenanceCommon";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { downtimeMasterKey, useDowntimeMaster } from "@/hooks/use-downtime-master";
import { downtimeStopsKey } from "@/hooks/use-downtime-stops";
import { notifyDone } from "@/lib/maintenance-feedback";
import type { DowntimeMaster, DowntimeRules } from "@/lib/downtime-master";

const TABS = ["calculation", "entry", "approval", "alerts", "maintenance"] as const;
const CLASSES = ["high", "medium", "low", "none"] as const;

/** Règles de la société : calcul des indicateurs et saisie des arrêts. */
export function DowntimeRulesCard({ tenant, canEdit }: { tenant: string; canEdit: boolean }) {
  const { t } = useTranslation("downtime");
  const master = useDowntimeMaster(tenant);
  if (master.isPending) return <p role="status">{t("loading")}</p>;
  if (!master.data) return <LoadError query={master} />;
  return <Card><CardContent className="pt-6"><UnsavedZone version={master.data.settings.version}><RulesForm tenant={tenant} canEdit={canEdit} rules={master.data.settings} source={master.data.oee_source} /></UnsavedZone></CardContent></Card>;
}

function RulesForm({ tenant, canEdit, rules, source }: { tenant: string; canEdit: boolean; rules: DowntimeRules; source: DowntimeMaster["oee_source"] }) {
  const { t } = useTranslation("downtime");
  const queryClient = useQueryClient();
  const { saved } = useUnsavedZone();
  const [params, setParams] = useSearchParams();
  const tab = TABS.find((value) => value === params.get("tab")) ?? "calculation";
  const [form, setForm] = useState({ ...rules, minor_stop_minutes: String(rules.minor_stop_minutes), check_grace_minutes: String(rules.check_grace_minutes), late_entry_hours: String(rules.late_entry_hours ?? ""), long_stop_hours: String(rules.long_stop_hours ?? ""), alert_open_stop_hours: String(rules.alert_open_stop_hours ?? ""), alert_shift_hours: String(rules.alert_shift_hours ?? ""),
    notice_delay_minutes: String(rules.notice_delay_minutes), notice_link_hours: String(rules.notice_link_hours), notice_gap_minutes: String(rules.notice_gap_minutes) });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true); setError("");
    try {
      await downtimeMasterRequest(tenant, "save_settings", form);
      await Promise.all([downtimeMasterKey(tenant), downtimeStopsKey(tenant)].map((queryKey) => queryClient.invalidateQueries({ queryKey })));
      saved();
      notifyDone(t("done.rules"));
    } catch (refusal) {
      setError(refusal instanceof Error ? refusal.message : t("actionFailed"));
    } finally { setBusy(false); }
  }
  const check = (name: "include_minor_stops" | "exclude_scheduled" | "reason_required" | "approval_second_person" | "approval_requires_proof" | "approval_requires_ack" | "publication_second_person" | "oee_enabled" | "cancel_own_only") => <label className="flex min-h-10 items-center gap-2 text-sm">
    <input type="checkbox" checked={form[name]} onChange={(event) => setForm({ ...form, [name]: event.target.checked })} />{t(`rules.${name}`)}</label>;

  return <form onSubmit={(event) => void save(event)}><fieldset disabled={!canEdit || busy} className="min-w-0 space-y-4">
    {/* Une seule fiche pour tous les onglets : enregistrer garde aussi ce qui est saisi dans les autres. */}
    <Tabs value={tab} onValueChange={(value) => setParams({ tab: value }, { replace: true })}>
      <TabsList className="h-auto flex-wrap justify-start">{TABS.map((value) => <TabsTrigger key={value} value={value}>{t(`rules.tabs.${value}`)}</TabsTrigger>)}</TabsList>
      <TabsContent value="calculation" className="grid gap-4 sm:grid-cols-2">
        <p className="text-sm text-muted-foreground sm:col-span-2">{t("rules.calculationHelp")}</p>
        <div><Label htmlFor="dt-r-minor">{t("rules.minor_stop_minutes")}</Label>
          <Input id="dt-r-minor" type="number" min={0} max={240} required value={form.minor_stop_minutes} onChange={(event) => setForm({ ...form, minor_stop_minutes: event.target.value })} /></div>
        <div><Label htmlFor="dt-r-grace">{t("rules.check_grace_minutes")}</Label>
          <Input id="dt-r-grace" type="number" min={0} max={240} required value={form.check_grace_minutes} onChange={(event) => setForm({ ...form, check_grace_minutes: event.target.value })} />
          <p className="text-xs text-muted-foreground">{t("rules.graceHelp")}</p></div>
        <div className="sm:col-span-2"><Label htmlFor="dt-r-line">{t("rules.line_rule")}</Label>
          <select id="dt-r-line" className={FIELD} value={form.line_rule} onChange={(event) => setForm({ ...form, line_rule: event.target.value as DowntimeRules["line_rule"] })}>
            {(["any_bottleneck", "all_bottlenecks"] as const).map((rule) => <option key={rule} value={rule}>{t(`lines.rules.${rule}`)}</option>)}</select>
          <p className="text-xs text-muted-foreground">{t("rules.lineRuleHelp")}</p></div>
        <div className="sm:col-span-2">{check("include_minor_stops")}{check("exclude_scheduled")}</div>
        <div className="space-y-2 sm:col-span-2"><h3 className="text-sm font-semibold">{t("oee.title")}</h3>
          {check("oee_enabled")}<p className="text-xs text-muted-foreground">{t("rules.oeeHelp")}</p>
          {form.oee_enabled && source && !(source.production && source.times_required) && <p role="note" className="rounded-md border border-warning bg-warning/10 p-3 text-sm">{t(source.production ? "rules.oeeTimes" : "rules.oeeProduction")}
            {source.production && <> <Link className={NOTE_LINK} to="/production/settings">{t("rules.toProduction")}</Link></>}</p>}</div>
      </TabsContent>
      <TabsContent value="entry" className="grid gap-4 sm:grid-cols-2">
        <p className="text-sm text-muted-foreground sm:col-span-2">{t("rules.entryHelp")}</p>
        <div><Label htmlFor="dt-r-late">{t("rules.late_entry_hours")}</Label>
          <Input id="dt-r-late" type="number" min={1} max={8760} placeholder={t("rules.noLimit")} value={form.late_entry_hours} onChange={(event) => setForm({ ...form, late_entry_hours: event.target.value })} /></div>
        <div className="self-end">{check("reason_required")}{check("cancel_own_only")}</div>
      </TabsContent>
      <TabsContent value="approval" className="space-y-2">
        <p className="text-sm text-muted-foreground">{t("rules.approvalHelp")}</p>
        {check("approval_second_person")}{check("approval_requires_proof")}{check("approval_requires_ack")}
        <h3 className="pt-3 text-sm font-semibold">{t("official.title")}</h3>
        <p className="text-sm text-muted-foreground">{t("rules.publicationHelp")}</p>
        <div className="max-w-sm"><Label htmlFor="dt-r-long">{t("rules.long_stop_hours")}</Label>
          <Input id="dt-r-long" type="number" min={1} max={8760} placeholder={t("rules.noCheck")} value={form.long_stop_hours} onChange={(event) => setForm({ ...form, long_stop_hours: event.target.value })} /></div>
        {check("publication_second_person")}
      </TabsContent>
      <TabsContent value="alerts" className="grid gap-4 sm:grid-cols-2">
        <p className="text-sm text-muted-foreground sm:col-span-2">{t("rules.alertsHelp")}</p>
        {(["alert_open_stop_hours", "alert_shift_hours"] as const).map((name) => <div key={name}><Label htmlFor={`dt-r-${name}`}>{t(`rules.${name}`)}</Label>
          <Input id={`dt-r-${name}`} type="number" min={1} max={8760} placeholder={t("rules.noAlert")} value={form[name]} onChange={(event) => setForm({ ...form, [name]: event.target.value })} /></div>)}
      </TabsContent>
      <TabsContent value="maintenance" className="grid gap-4 sm:grid-cols-2">
        <p className="text-sm text-muted-foreground sm:col-span-2">{t("rules.maintenanceHelp")}</p>
        {CLASSES.map((one) => <div key={one}><Label htmlFor={`dt-r-class-${one}`}>{t(`notice.classes.${one}`)}</Label>
          <select id={`dt-r-class-${one}`} className={FIELD} value={form.notice_rules[one]} onChange={(event) => setForm({ ...form, notice_rules: { ...form.notice_rules, [one]: event.target.value as DowntimeRules["notice_rules"]["high"] } })}>
            {(["auto", "propose", "none"] as const).map((rule) => <option key={rule} value={rule}>{t(`rules.notice.${rule}`)}</option>)}</select></div>)}
        {([["notice_delay_minutes", 1440], ["notice_gap_minutes", 1440], ["notice_link_hours", 720]] as const).map(([name, max]) => <div key={name}><Label htmlFor={`dt-r-${name}`}>{t(`rules.${name}`)}</Label>
          <Input id={`dt-r-${name}`} type="number" min={0} max={max} required value={form[name]} onChange={(event) => setForm({ ...form, [name]: event.target.value })} /></div>)}
      </TabsContent>
    </Tabs>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {canEdit ? <Button type="submit">{t("master.save")}</Button> : <p className="text-sm text-muted-foreground">{t("rules.readOnly")}</p>}
  </fieldset></form>;
}
