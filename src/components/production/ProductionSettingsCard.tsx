import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { productionKeys, productionSettingsRequest as rpc } from "@/api/production";
import { useInventoryItemCatalog } from "@/hooks/use-inventory-data";

type Flag = "approval_second_person" | "backflush_default" | "require_activity_rate" | "release_requires_availability"
  | "check_confirmed_quantity" | "allow_future_dates" | "auto_receipt";
const CLOSE_CONTROLS = ["off", "info", "warning", "block"] as const;
const MISSING_COST = ["off", "warning", "block"] as const;
type Values = Record<Flag, boolean> & { over_receipt_pct: number | string; request_retention_days: number | string; close_control: typeof CLOSE_CONTROLS[number]; missing_cost_control: typeof MISSING_COST[number] };
// release_requires_availability was removed by V384: the release follows the Stock availability check. Its label stays for past events.
const FLAGS: Flag[] = ["approval_second_person", "backflush_default", "require_activity_rate", "check_confirmed_quantity", "auto_receipt", "allow_future_dates"];
const SWITCH_ID: Record<Flag, string> = { approval_second_person: "production-second-person", backflush_default: "production-backflush-default",
  require_activity_rate: "production-require-rate", release_requires_availability: "production-release-availability",
  check_confirmed_quantity: "production-check-quantity", allow_future_dates: "production-future-dates", auto_receipt: "production-auto-receipt" };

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
  const changes = Object.fromEntries(Object.entries(draft).filter(([k, v]) => String(v) !== String(s[k as keyof Values]))
    .map(([k, v]) => [k, k === "request_retention_days" ? Number(v) : v]));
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
    : k === "close_control" ? `${t("settingsCard.field.close_control")} : ${t(`settingsCard.closeControl.${String(e.after[k])}`)}`
    : k === "missing_cost_control" ? `${t("settingsCard.field.missing_cost_control")} : ${t(`settingsCard.missingCost.${String(e.after[k])}`)}`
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
      <p className="text-muted-foreground">{t("settingsCard.availabilityInStock")}</p>
      <div className="grid max-w-md gap-1">
        <label className="font-medium" htmlFor="production-over-receipt">{t("settingsCard.field.over_receipt_pct")}</label>
        <Input id="production-over-receipt" className="max-w-32" inputMode="decimal" disabled={!s.can_edit || pending} value={pct}
          onChange={event => { setDraft(d => ({ ...d, over_receipt_pct: event.target.value.replace(",", ".") })); setSuccess(""); }} />
        <span className="text-muted-foreground">{t("settingsCard.help.over_receipt_pct")}</span>
      </div>
      <div className="grid max-w-md gap-1">
        <label className="font-medium" htmlFor="production-missing-cost">{t("settingsCard.field.missing_cost_control")}</label>
        <select id="production-missing-cost" className={selectClass} disabled={!s.can_edit || pending} value={draft.missing_cost_control ?? s.missing_cost_control}
          onChange={event => { setDraft(d => ({ ...d, missing_cost_control: event.target.value as Values["missing_cost_control"] })); setSuccess(""); }}>
          {MISSING_COST.map(k => <option key={k} value={k}>{t(`settingsCard.missingCost.${k}`)}</option>)}
        </select>
        <span className="text-muted-foreground">{t("settingsCard.help.missing_cost_control")}</span>
      </div>
      <div className="grid max-w-md gap-1">
        <label className="font-medium" htmlFor="production-close-control">{t("settingsCard.field.close_control")}</label>
        <select id="production-close-control" className={selectClass} disabled={!s.can_edit || pending} value={draft.close_control ?? s.close_control}
          onChange={event => { setDraft(d => ({ ...d, close_control: event.target.value as Values["close_control"] })); setSuccess(""); }}>
          {CLOSE_CONTROLS.map(k => <option key={k} value={k}>{t(`settingsCard.closeControl.${k}`)}</option>)}
        </select>
        <span className="text-muted-foreground">{t("settingsCard.help.close_control")}</span>
      </div>
      <div className="grid max-w-md gap-1">
        <label className="font-medium" htmlFor="production-retention">{t("settingsCard.field.request_retention_days")}</label>
        <Input id="production-retention" type="number" min={30} max={3650} step={1} className="max-w-32" disabled={!s.can_edit || pending} value={String(draft.request_retention_days ?? s.request_retention_days ?? 90)}
          onChange={event => { setDraft(d => ({ ...d, request_retention_days: event.target.value })); setSuccess(""); }} />
        <span className="text-muted-foreground">{t("settingsCard.help.request_retention_days")}</span>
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
      {s.can_edit && <ItemPolicyForm tenant={tenant} onSaved={() => client.invalidateQueries({ queryKey: key })} />}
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

const selectClass = "h-10 w-full rounded-md border border-input bg-background px-3 text-sm";

/** Consommation automatique propre à un article : elle prime sur la valeur de la société ; « par défaut » la retire. */
function ItemPolicyForm({ tenant, onSaved }: { tenant: string; onSaved: () => Promise<unknown> }) {
  const { t } = useTranslation("production");
  const catalog = useInventoryItemCatalog();
  const [item, setItem] = useState("");
  const [mode, setMode] = useState<"default" | "on" | "off">("on");
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const items = (catalog.data ?? []).filter(i => ((i as { item_type?: string }).item_type ?? "stock") === "stock");
  async function apply() {
    setPending(true); setError(""); setDone("");
    try {
      await rpc(tenant, "item_policy", { item_id: item, backflush: mode === "default" ? null : mode === "on", reason: reason.trim() });
      setReason(""); setDone(t("settingsCard.saved"));
      await onSaved();
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
    finally { setPending(false); }
  }
  return <form className="grid gap-2 rounded-md border p-3 sm:grid-cols-2" onSubmit={event => { event.preventDefault(); void apply(); }}>
    <h3 className="font-medium sm:col-span-2">{t("settingsCard.itemPolicyForm")}</h3>
    <label className="grid gap-1" htmlFor="production-policy-item">{t("settingsCard.itemPolicyItem")}
      <select id="production-policy-item" className={selectClass} value={item} disabled={pending} onChange={e => setItem(e.target.value)}>
        <option value="">{t("orders.choose")}</option>
        {items.map(i => <option key={i.id} value={i.id}>{i.code} · {i.name}</option>)}
      </select></label>
    <label className="grid gap-1" htmlFor="production-policy-mode">{t("settingsCard.itemPolicyMode")}
      <select id="production-policy-mode" className={selectClass} value={mode} disabled={pending} onChange={e => setMode(e.target.value as typeof mode)}>
        <option value="on">{t("settingsCard.backflushOn")}</option>
        <option value="off">{t("settingsCard.backflushOff")}</option>
        <option value="default">{t("settingsCard.itemPolicyDefault")}</option>
      </select></label>
    <label className="grid gap-1 sm:col-span-2" htmlFor="production-policy-reason">{t("settingsCard.itemPolicyReason")}
      <Input id="production-policy-reason" maxLength={500} value={reason} disabled={pending} onChange={e => setReason(e.target.value)} /></label>
    {catalog.isError && <p role="alert" className="sm:col-span-2">{catalog.error.message}</p>}
    {error && <p role="alert" className="sm:col-span-2">{error}</p>}
    {done && <p role="status" className="sm:col-span-2">{done}</p>}
    <div className="sm:col-span-2"><Button disabled={pending || !item || !reason.trim()}>{t("settingsCard.itemPolicyApply")}</Button></div>
  </form>;
}
