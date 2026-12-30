import { useTranslation } from "react-i18next";
import { PageHeader } from "@/components/PageHeader";
import { useEffect, useState } from "react";
import { PageShell } from "@/components/PageShell";
import { RiskRolesPanel } from "@/components/RiskRolesPanel";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useGrcPerms, useRiskSettings, useSaveRiskSettings } from "@/hooks/use-grc";

/* Risques → Paramètres : échelle de cotation, seuils de criticité, appétence, revue périodique ; rôles. */
export default function RiskSettings() {
  const { t } = useTranslation("grc");
  const perms = useGrcPerms();
  const { data } = useRiskSettings();
  const save = useSaveRiskSettings();
  const [f, setF] = useState({ scale_max: "5", medium_from: "5", high_from: "10", critical_from: "15", appetite_score: "", review_days: "" });
  useEffect(() => {
    if (data) setF({ scale_max: String(data.scale_max), medium_from: String(data.medium_from), high_from: String(data.high_from), critical_from: String(data.critical_from),
      appetite_score: data.appetite_score == null ? "" : String(data.appetite_score), review_days: data.review_days == null ? "" : String(data.review_days) });
  }, [data]);
  const n = (v: string) => Number(v);
  const max = n(f.scale_max) ** 2;
  const err = !(n(f.scale_max) >= 3 && n(f.scale_max) <= 10) ? t("risk_settings.scale_error")
    : !(1 <= n(f.medium_from) && n(f.medium_from) <= n(f.high_from) && n(f.high_from) <= n(f.critical_from) && n(f.critical_from) <= max) ? t("risk_settings.thresholds_error", { max })
    : f.appetite_score && !(n(f.appetite_score) >= 1 && n(f.appetite_score) <= max) ? t("risk_settings.appetite_error", { max }) : "";
  const field = (k: keyof typeof f, label: string, hint?: string) => (
    <div className="space-y-1"><label htmlFor={`rs-${k}`} className="text-xs font-medium">{label}</label>
      <Input id={`rs-${k}`} inputMode="numeric" className="h-8 text-xs w-32 max-w-full" disabled={!perms.risksSettings} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} />
      {hint && <p className="text-[10px] text-muted-foreground">{hint}</p>}</div>
  );
  return (
    <PageShell>
      <Breadcrumb items={[{ label: t("shared.governance") }, { label: t("shared.risks"), href: "/risk" }, { label: t("shared.settings") }]} />
      <GuidanceBanner title={t("risk_settings.guidance_title")} description={t("risk_settings.guidance")} />
      <PageHeader title={<span className="inline-flex flex-wrap items-center gap-2">{t("risk_settings.title")}</span>} />
      <section className="bg-card border border-border rounded-lg p-4 space-y-3" data-testid="risk-settings">
        <h2 className="text-sm font-semibold">{t("risk_settings.section")}</h2>
        <div className="flex flex-wrap gap-4">
          {field("scale_max", t("risk_settings.scale"))}
          {field("medium_from", t("risk_settings.medium"))}
          {field("high_from", t("risk_settings.high"))}
          {field("critical_from", t("risk_settings.critical"))}
          {field("appetite_score", t("risk_settings.appetite"), t("risk_settings.appetite_hint"))}
          {field("review_days", t("risk_settings.review"), t("risk_settings.review_hint"))}
        </div>
        {err && <p className="text-xs text-destructive">{err}</p>}
        {perms.risksSettings ? (
          <Button size="sm" disabled={Boolean(err) || save.isPending} onClick={() => save.mutate({ scale_max: n(f.scale_max), medium_from: n(f.medium_from), high_from: n(f.high_from),
            critical_from: n(f.critical_from), appetite_score: f.appetite_score ? n(f.appetite_score) : null, review_days: f.review_days ? n(f.review_days) : null })}>{t("common:actions.save")}</Button>
        ) : <p className="text-xs text-muted-foreground">{t("shared.edit_right_settings")}</p>}
      </section>
      <section className="space-y-2">
        <h2 className="text-sm font-semibold">{t("shared.roles")}</h2>
        <p className="text-xs text-muted-foreground">{t("risk_settings.rights")}</p>
        <RiskRolesPanel />
      </section>
    </PageShell>
  );
}
