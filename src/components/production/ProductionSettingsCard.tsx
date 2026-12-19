import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { productionKeys, productionSettingsRequest as rpc } from "@/api/production";

type Flag = "approval_second_person" | "backflush_default" | "require_activity_rate" | "release_requires_availability";
type Values = Record<Flag, boolean> & { over_receipt_pct: number | string };
const FLAGS: Flag[] = ["approval_second_person", "backflush_default", "require_activity_rate", "release_requires_availability"];
const SWITCH_ID: Record<Flag, string> = { approval_second_person: "production-second-person", backflush_default: "production-backflush-default",
  require_activity_rate: "production-require-rate", release_requires_availability: "production-release-availability" };

export interface ProductionSettings extends Values {
  tenant_id: string;
  updated_at: string | null;
  can_edit: boolean;
  item_policies?: { item_id: string; item_code: string; item_name: string; backflush: boolean }[];
  events: { seq: number; before: Record<string, unknown>; after: Record<string, unknown>; reason: string; occurred_at: string }[];
}

/**
 * Paramètres de la Production : séparation des tâches (V380, audit 47 PP-7) et exécution des ordres (V381, audit 49).
 * La base refuse toute écriture sans production.settings et sans motif ; chaque changement est journalisé.
 */
export function ProductionSettingsCard({ tenant }: { tenant: string }) {
  const { t, i18n } = useTranslation("production");
  const client = useQueryClient();
  const key = [...productionKeys.scope(tenant), "settings"];
  const query = useQuery({ queryKey: key, queryFn: () => rpc<ProductionSettings>(tenant, "read"), retry: false });
  const [draft, setDraft] = useState<Partial<Values>>({});
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  if (query.isError) return <Card><CardContent role="alert" className="pt-6">{query.error.message}</CardContent></Card>;
  if (!query.data) return <p role="status">{t("settingsCard.loading")}</p>;
  const s = query.data;
  const flag = (k: Flag) => draft[k] ?? s[k];
  const pct = String(draft.over_receipt_pct ?? s.over_receipt_pct ?? 0);
  const changes = Object.fromEntries(Object.entries(draft).filter(([k, v]) => String(v) !== String(s[k as keyof Values])));
  const changed = Object.keys(changes).length > 0;
  async function save() {
    setPending(true); setError(""); setSuccess("");
    try {
      await rpc(tenant, "save", { ...changes, reason: reason.trim() });
      setDraft({}); setReason(""); setSuccess(t("settingsCard.saved"));
      await client.invalidateQueries({ queryKey: key });
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
    finally { setPending(false); }
  }
  const date = (iso: string) => new Date(iso).toLocaleString(i18n.language);
  const describe = (e: ProductionSettings["events"][number]) => Object.keys(e.after).filter(k => k !== "backflush" || !("item_id" in e.after)).map(k =>
    k === "approval_second_person" ? t(e.after[k] ? "settingsCard.turnedOn" : "settingsCard.turnedOff")
    : k === "item_id" ? t("settingsCard.itemPolicyChanged")
    : `${t(`settingsCard.field.${k}`)} : ${String(e.before[k] ?? "—")} → ${String(e.after[k] ?? "—")}`).join(" · ");
  return <Card><CardHeader><CardTitle>{t("settingsCard.title")}</CardTitle></CardHeader>
    <CardContent className="min-w-0 space-y-4 text-sm">
      {FLAGS.map(k => <div key={k} className="flex items-start gap-3">
        <Switch id={SWITCH_ID[k]} checked={flag(k)} disabled={!s.can_edit || pending}
          onCheckedChange={checked => { setDraft(d => ({ ...d, [k]: checked })); setSuccess(""); }} />
        <label htmlFor={SWITCH_ID[k]} className="min-w-0 space-y-1">
          <span className="block font-medium">{t(k === "approval_second_person" ? "settingsCard.secondPerson" : `settingsCard.field.${k}`)}</span>
          <span className="block text-muted-foreground">{k === "approval_second_person"
            ? t(flag(k) ? "settingsCard.secondPersonOn" : "settingsCard.secondPersonOff") : t(`settingsCard.help.${k}`)}</span>
        </label>
      </div>)}
      <div className="grid max-w-md gap-1">
        <label className="font-medium" htmlFor="production-over-receipt">{t("settingsCard.field.over_receipt_pct")}</label>
        <Input id="production-over-receipt" className="max-w-32" inputMode="decimal" disabled={!s.can_edit || pending} value={pct}
          onChange={event => { setDraft(d => ({ ...d, over_receipt_pct: event.target.value.replace(",", ".") })); setSuccess(""); }} />
        <span className="text-muted-foreground">{t("settingsCard.help.over_receipt_pct")}</span>
      </div>
      {!s.can_edit && <p className="text-muted-foreground">{t("settingsCard.readOnly")}</p>}
      {s.can_edit && changed && <form className="space-y-2" onSubmit={event => { event.preventDefault(); void save(); }}>
        <label className="block space-y-1" htmlFor="production-settings-reason">{t("settingsCard.reason")}</label>
        <Textarea id="production-settings-reason" required maxLength={500} value={reason} disabled={pending} onChange={event => setReason(event.target.value)} />
        <div className="flex flex-wrap gap-2">
          <Button disabled={pending || !reason.trim()}>{t("settingsCard.save")}</Button>
          <Button type="button" variant="outline" disabled={pending} onClick={() => { setDraft({}); setReason(""); }}>{t("settingsCard.cancel")}</Button>
        </div>
      </form>}
      {error && <p role="alert">{error}</p>}
      {success && <p role="status">{success}</p>}
      {!!s.item_policies?.length && <div className="space-y-1">
        <h3 className="font-medium">{t("settingsCard.itemPolicies")}</h3>
        <ul className="space-y-1">{s.item_policies.map(p => <li key={p.item_id} className="text-muted-foreground">
          {p.item_code} · {p.item_name} · {t(p.backflush ? "settingsCard.backflushOn" : "settingsCard.backflushOff")}</li>)}</ul>
      </div>}
      {s.events.length > 0 && <div className="space-y-1">
        <h3 className="font-medium">{t("settingsCard.history")}</h3>
        <ul className="space-y-1">{s.events.map(e => <li key={e.seq} className="break-words text-muted-foreground">
          {date(e.occurred_at)} · {describe(e)} · {e.reason}
        </li>)}</ul>
      </div>}
    </CardContent></Card>;
}
