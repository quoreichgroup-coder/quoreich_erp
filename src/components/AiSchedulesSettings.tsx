import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { useAiSchedules, useUpsertAiSchedule, type AiScheduleRow } from "@/hooks/use-ai-insights";
import { toast } from "sonner";
import { Bot, Calendar, Save, Sparkles } from "lucide-react";
import { format } from "date-fns";
import { enGB, fr } from "date-fns/locale";
import { lazyValue } from "@/i18n/lazy-value";
import { useTranslation } from "react-i18next";
import { i18n, tr } from "@/i18n";

const dateLocale = () => (i18n.language === "en" ? enGB : fr);

const TYPES = lazyValue((): Array<{ key: AiScheduleRow["analysis_type"]; label: string; desc: string }> => [
  { key: "cashflow_forecast", label: tr("pilotage:ai_schedules.cashflow"), desc: tr("pilotage:ai_schedules.cashflow_text") },
  { key: "gl_anomaly_detection", label: tr("pilotage:ai_history.type_anomalies"), desc: tr("pilotage:ai_schedules.anomalies_text") },
]);

interface FormState {
  enabled: boolean;
  frequency: "daily" | "weekly" | "monthly";
}

export function AiSchedulesSettings() {
  useTranslation("pilotage");
  const { data: schedules = [], isLoading } = useAiSchedules();
  const upsert = useUpsertAiSchedule();
  const [forms, setForms] = useState<Record<string, FormState>>({});

  useEffect(() => {
    const next: Record<string, FormState> = {};
    for (const t of TYPES) {
      const existing = schedules.find((s) => s.analysis_type === t.key);
      next[t.key] = {
        enabled: existing?.enabled ?? false,
        frequency: (existing?.frequency as FormState["frequency"]) ?? "daily",
      };
    }
    setForms(next);
  }, [schedules]);

  const save = async (type: AiScheduleRow["analysis_type"]) => {
    const f = forms[type];
    if (!f) return;
    try {
      await upsert.mutateAsync({
        analysis_type: type,
        frequency: f.frequency,
        enabled: f.enabled,
      });
      toast.success(tr("pilotage:ai_schedules.saved"), { description: TYPES.find((t) => t.key === type)?.label });
    } catch (e) {
      toast.error(tr("pilotage:alerts.error"), { description: (e as Error).message });
    }
  };

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center gap-2">
          <Bot className="w-5 h-5 text-primary" />
          <CardTitle>{tr("pilotage:ai_schedules.title")}</CardTitle>
        </div>
        <CardDescription>
          {tr("pilotage:ai_schedules.description")}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {isLoading && <p className="text-sm text-muted-foreground">{tr("pilotage:shared.loading_dots")}</p>}
        {TYPES.map((t) => {
          const existing = schedules.find((s) => s.analysis_type === t.key);
          const f = forms[t.key] ?? { enabled: false, frequency: "daily" as const };
          return (
            <div key={t.key} className="border rounded-lg p-4 space-y-3">
              <div className="flex items-start justify-between gap-3 flex-wrap">
                <div>
                  <div className="flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-primary" />
                    <span className="font-medium">{t.label}</span>
                    {existing?.enabled && <Badge variant="default" className="text-[10px]">{tr("pilotage:ai_schedules.active")}</Badge>}
                  </div>
                  <p className="text-xs text-muted-foreground mt-1">{t.desc}</p>
                </div>
                <div className="flex items-center gap-2">
                  <Label htmlFor={`enabled-${t.key}`} className="text-xs">{tr("pilotage:ai_schedules.enabled")}</Label>
                  <Switch
                    id={`enabled-${t.key}`}
                    checked={f.enabled}
                    onCheckedChange={(v) => setForms((s) => ({ ...s, [t.key]: { ...f, enabled: v } }))}
                  />
                </div>
              </div>
              <div className="flex items-end gap-2 flex-wrap">
                <div>
                  <Label className="text-xs">{tr("pilotage:ai_schedules.frequency")}</Label>
                  <Select
                    value={f.frequency}
                    onValueChange={(v) => setForms((s) => ({ ...s, [t.key]: { ...f, frequency: v as FormState["frequency"] } }))}
                  >
                    <SelectTrigger className="w-[180px] mt-1"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="daily">{tr("pilotage:ai_schedules.daily")}</SelectItem>
                      <SelectItem value="weekly">{tr("pilotage:ai_schedules.weekly")}</SelectItem>
                      <SelectItem value="monthly">{tr("pilotage:ai_schedules.monthly")}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                {existing?.last_run_at && (
                  <div className="text-xs text-muted-foreground flex items-center gap-1">
                    <Calendar className="w-3 h-3" />
                    {tr("pilotage:ai_schedules.last_run", { date: format(new Date(existing.last_run_at), "dd MMM HH:mm", { locale: dateLocale() }) })}
                  </div>
                )}
                {existing?.next_run_at && existing.enabled && (
                  <div className="text-xs text-muted-foreground flex items-center gap-1">
                    <Calendar className="w-3 h-3" />
                    {tr("pilotage:ai_schedules.next_run", { date: format(new Date(existing.next_run_at), "dd MMM HH:mm", { locale: dateLocale() }) })}
                  </div>
                )}
                <Button
                  size="sm"
                  className="ml-auto"
                  onClick={() => save(t.key)}
                  disabled={upsert.isPending}
                >
                  <Save className="w-4 h-4 mr-1" /> {tr("common:actions.save")}
                </Button>
              </div>
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}
