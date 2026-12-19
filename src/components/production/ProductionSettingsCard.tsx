import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { productionKeys, productionSettingsRequest as rpc } from "@/api/production";

export interface ProductionSettings {
  tenant_id: string;
  approval_second_person: boolean;
  updated_at: string | null;
  can_edit: boolean;
  events: { seq: number; before: { approval_second_person: boolean }; after: { approval_second_person: boolean }; reason: string; occurred_at: string }[];
}

/** Séparation des tâches paramétrable (V380, audit 47 PP-7). La base refuse toute écriture sans production.settings. */
export function ProductionSettingsCard({ tenant }: { tenant: string }) {
  const { t, i18n } = useTranslation("production");
  const client = useQueryClient();
  const key = [...productionKeys.scope(tenant), "settings"];
  const query = useQuery({ queryKey: key, queryFn: () => rpc<ProductionSettings>(tenant, "read"), retry: false });
  const [wanted, setWanted] = useState<boolean | null>(null);
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  if (query.isError) return <Card><CardContent role="alert" className="pt-6">{query.error.message}</CardContent></Card>;
  if (!query.data) return <p role="status">{t("settingsCard.loading")}</p>;
  const s = query.data;
  const value = wanted ?? s.approval_second_person;
  const changed = value !== s.approval_second_person;
  async function save() {
    setPending(true); setError(""); setSuccess("");
    try {
      await rpc(tenant, "save", { approval_second_person: value, reason: reason.trim() });
      setWanted(null); setReason(""); setSuccess(t("settingsCard.saved"));
      await client.invalidateQueries({ queryKey: key });
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
    finally { setPending(false); }
  }
  const date = (iso: string) => new Date(iso).toLocaleString(i18n.language);
  return <Card><CardHeader><CardTitle>{t("settingsCard.title")}</CardTitle></CardHeader>
    <CardContent className="min-w-0 space-y-4 text-sm">
      <div className="flex items-start gap-3">
        <Switch id="production-second-person" checked={value} disabled={!s.can_edit || pending}
          onCheckedChange={checked => { setWanted(checked); setSuccess(""); }} />
        <label htmlFor="production-second-person" className="min-w-0 space-y-1">
          <span className="block font-medium">{t("settingsCard.secondPerson")}</span>
          <span className="block text-muted-foreground">{t(value ? "settingsCard.secondPersonOn" : "settingsCard.secondPersonOff")}</span>
        </label>
      </div>
      {!s.can_edit && <p className="text-muted-foreground">{t("settingsCard.readOnly")}</p>}
      {s.can_edit && changed && <form className="space-y-2" onSubmit={event => { event.preventDefault(); void save(); }}>
        <label className="block space-y-1" htmlFor="production-settings-reason">{t("settingsCard.reason")}</label>
        <Textarea id="production-settings-reason" required maxLength={500} value={reason} disabled={pending} onChange={event => setReason(event.target.value)} />
        <div className="flex flex-wrap gap-2">
          <Button disabled={pending || !reason.trim()}>{t("settingsCard.save")}</Button>
          <Button type="button" variant="outline" disabled={pending} onClick={() => { setWanted(null); setReason(""); }}>{t("settingsCard.cancel")}</Button>
        </div>
      </form>}
      {error && <p role="alert">{error}</p>}
      {success && <p role="status">{success}</p>}
      {s.events.length > 0 && <div className="space-y-1">
        <h3 className="font-medium">{t("settingsCard.history")}</h3>
        <ul className="space-y-1">{s.events.map(e => <li key={e.seq} className="break-words text-muted-foreground">
          {date(e.occurred_at)} · {t(e.after.approval_second_person ? "settingsCard.turnedOn" : "settingsCard.turnedOff")} · {e.reason}
        </li>)}</ul>
      </div>}
    </CardContent></Card>;
}
