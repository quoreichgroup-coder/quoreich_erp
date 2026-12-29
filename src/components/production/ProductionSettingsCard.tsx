import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { UnsavedZone, useUnsavedZone } from "@/components/maintenance/common/unsaved";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { productionKeys, productionSettingsRequest as rpc } from "@/api/production";
import { useInventoryItemCatalog } from "@/hooks/use-inventory-data";

type Flag = "approval_second_person" | "backflush_default" | "require_activity_rate" | "release_requires_availability"
  | "check_confirmed_quantity" | "allow_future_dates" | "auto_receipt" | "confirmation_times_required";
const CLOSE_CONTROLS = ["off", "info", "warning", "block"] as const;
const MISSING_COST = ["off", "warning", "block"] as const;
type Values = Record<Flag, boolean> & { over_receipt_pct: number | string; request_retention_days: number | string; close_control: typeof CLOSE_CONTROLS[number]; missing_cost_control: typeof MISSING_COST[number] };
// release_requires_availability was removed by V384: the release follows the Stock availability check. Its label stays for past events.
const FLAGS: Flag[] = ["approval_second_person", "backflush_default", "require_activity_rate", "check_confirmed_quantity", "auto_receipt", "allow_future_dates", "confirmation_times_required"];
const SWITCH_ID: Record<Flag, string> = { approval_second_person: "production-second-person", backflush_default: "production-backflush-default",
  require_activity_rate: "production-require-rate", release_requires_availability: "production-release-availability",
  check_confirmed_quantity: "production-check-quantity", allow_future_dates: "production-future-dates", auto_receipt: "production-auto-receipt",
  confirmation_times_required: "production-times-required" };

export interface ProductionSettings extends Values {
  tenant_id: string;
  updated_at: string | null;
  can_edit: boolean;
  item_policies?: { item_id: string; item_code: string; item_name: string; backflush: boolean }[];
  events: { seq: number; before: Record<string, unknown>; after: Record<string, unknown>; reason: string; occurred_at: string }[];
}

/** Une carte par sujet : chacune porte sa saisie, son motif et son bouton, et s'enregistre seule. */
type Key = keyof Values;
const CARDS = {
  approval: ["approval_second_person"],
  shop: ["check_confirmed_quantity", "confirmation_times_required", "allow_future_dates", "over_receipt_pct"],
  stock: ["backflush_default", "auto_receipt"],
  costs: ["require_activity_rate", "missing_cost_control"],
  close: ["close_control"],
  technical: ["request_retention_days"],
} satisfies Record<string, Key[]>;
type CardId = keyof typeof CARDS;
const isFlag = (k: Key): k is Flag => (FLAGS as Key[]).includes(k);

/**
 * Paramètres de la Production : séparation des tâches (V380, audit 47 PP-7) et exécution des ordres (V381, audit 49).
 * La base refuse toute écriture sans production.settings et sans motif ; chaque changement est journalisé.
 */
export function ProductionSettingsCard({ tenant }: { tenant: string }) {
  const { t, i18n } = useTranslation("production");
  const client = useQueryClient();
  const key = [...productionKeys.scope(tenant), "settings"];
  const query = useQuery({ queryKey: key, queryFn: () => rpc<ProductionSettings>(tenant, "read"), retry: false });
  // Le message vit ici : une carte enregistrée se remonte avec les valeurs à jour et perdrait le sien.
  const [success, setSuccess] = useState("");
  if (query.isError) return <Card><CardContent role="alert" className="pt-6">{query.error.message}</CardContent></Card>;
  if (!query.data) return <p role="status">{t("settingsCard.loading")}</p>;
  const s = query.data;
  const version = s.events[0]?.seq ?? 0;
  const saved = async () => { setSuccess(t("settingsCard.saved")); await client.invalidateQueries({ queryKey: key }); };
  const date = (iso: string) => new Date(iso).toLocaleString(i18n.language);
  const describe = (e: ProductionSettings["events"][number]) => Object.keys(e.after).filter(k => k !== "backflush" || !("item_id" in e.after)).map(k =>
    k === "approval_second_person" ? t(e.after[k] ? "settingsCard.turnedOn" : "settingsCard.turnedOff")
    : k === "item_id" ? t("settingsCard.itemPolicyChanged")
    : k === "close_control" ? `${t("settingsCard.field.close_control")} : ${t(`settingsCard.closeControl.${String(e.after[k])}`)}`
    : k === "missing_cost_control" ? `${t("settingsCard.field.missing_cost_control")} : ${t(`settingsCard.missingCost.${String(e.after[k])}`)}`
    : `${t(`settingsCard.field.${k}`)} : ${String(e.before[k] ?? "—")} → ${String(e.after[k] ?? "—")}`).join(" · ");
  return <section aria-label={t("settingsCard.title")} className="min-w-0 space-y-4 text-sm">
    {!s.can_edit && <p className="text-muted-foreground">{t("settingsCard.readOnly")}</p>}
    {success && <p role="status">{success}</p>}
    <div className="grid min-w-0 gap-4 lg:grid-cols-2">
      {(Object.keys(CARDS) as CardId[]).map(id => <UnsavedZone key={id} version={version} className="min-w-0">
        <SettingsGroup id={id} tenant={tenant} settings={s} onEdit={() => setSuccess("")} onSaved={saved} /></UnsavedZone>)}
      <Card className="min-w-0"><CardHeader><CardTitle>{t("settingsCard.itemPolicies")}</CardTitle></CardHeader><CardContent className="space-y-4">
        {s.can_edit && <UnsavedZone version={version} className="min-w-0"><ItemPolicyForm tenant={tenant} onSaved={saved} /></UnsavedZone>}
        {s.item_policies?.length ? <ul className="space-y-1">{s.item_policies.map(p => <li key={p.item_id} className="text-muted-foreground">
          {p.item_code} · {p.item_name} · {t(p.backflush ? "settingsCard.backflushOn" : "settingsCard.backflushOff")}</li>)}</ul>
          : <p className="text-muted-foreground">{t("settingsCard.noItemPolicy")}</p>}
      </CardContent></Card>
    </div>
    {s.events.length > 0 && <Card><CardHeader><CardTitle>{t("settingsCard.history")}</CardTitle></CardHeader><CardContent>
      <ul className="space-y-1">{s.events.map(e => <li key={e.seq} className="break-words text-muted-foreground">
        {date(e.occurred_at)} · {describe(e)} · {e.reason}
      </li>)}</ul>
    </CardContent></Card>}
  </section>;
}

function SettingsGroup({ id, tenant, settings: s, onEdit, onSaved }: { id: CardId; tenant: string; settings: ProductionSettings; onEdit: () => void; onSaved: () => Promise<unknown> }) {
  const { t } = useTranslation("production");
  const zone = useUnsavedZone();
  const [draft, setDraft] = useState<Partial<Values>>({});
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const keys: Key[] = CARDS[id];
  const disabled = !s.can_edit || pending;
  const changes = Object.fromEntries(Object.entries(draft).filter(([k, v]) => String(v) !== String(s[k as Key]))
    .map(([k, v]) => [k, k === "request_retention_days" ? Number(v) : v]));
  const put = (patch: Partial<Values>) => { setDraft(d => ({ ...d, ...patch })); onEdit(); };
  const clear = () => { setDraft({}); setReason(""); setError(""); zone.saved(); };
  async function save() {
    setPending(true); setError("");
    try {
      await rpc(tenant, "save", { ...changes, reason: reason.trim() });
      clear();
      await onSaved();
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
    finally { setPending(false); }
  }
  const field = (k: Key) => {
    if (isFlag(k)) {
      const on = draft[k] ?? s[k];
      return <div key={k} className="flex items-start gap-3">
        <Switch id={SWITCH_ID[k]} checked={on} disabled={disabled} onCheckedChange={checked => put({ [k]: checked })} />
        <label htmlFor={SWITCH_ID[k]} className="min-w-0 space-y-1">
          <span className="block font-medium">{t(k === "approval_second_person" ? "settingsCard.secondPerson" : `settingsCard.field.${k}`)}</span>
          <span className="block text-muted-foreground">{k === "approval_second_person"
            ? t(on ? "settingsCard.secondPersonOn" : "settingsCard.secondPersonOff") : t(`settingsCard.help.${k}`)}</span>
        </label>
      </div>;
    }
    const input = k === "over_receipt_pct" ? <Input id="production-over-receipt" className="max-w-32" inputMode="decimal" disabled={disabled}
        value={String(draft.over_receipt_pct ?? s.over_receipt_pct ?? 0)} onChange={event => put({ over_receipt_pct: event.target.value.replace(",", ".") })} />
      : k === "request_retention_days" ? <Input id="production-retention" type="number" min={30} max={3650} step={1} className="max-w-32" disabled={disabled}
        value={String(draft.request_retention_days ?? s.request_retention_days ?? 90)} onChange={event => put({ request_retention_days: event.target.value })} />
      : k === "missing_cost_control" ? <select id="production-missing-cost" className={selectClass} disabled={disabled} value={draft.missing_cost_control ?? s.missing_cost_control}
        onChange={event => put({ missing_cost_control: event.target.value as Values["missing_cost_control"] })}>
        {MISSING_COST.map(v => <option key={v} value={v}>{t(`settingsCard.missingCost.${v}`)}</option>)}</select>
      : <select id="production-close-control" className={selectClass} disabled={disabled} value={draft.close_control ?? s.close_control}
        onChange={event => put({ close_control: event.target.value as Values["close_control"] })}>
        {CLOSE_CONTROLS.map(v => <option key={v} value={v}>{t(`settingsCard.closeControl.${v}`)}</option>)}</select>;
    return <div key={k} className="grid gap-1">
      <label className="font-medium" htmlFor={input.props.id}>{t(`settingsCard.field.${k}`)}</label>{input}
      <span className="text-muted-foreground">{t(`settingsCard.help.${k}`)}</span>
    </div>;
  };
  const reasonId = `production-settings-reason-${id}`;
  return <Card className="h-full"><CardHeader><CardTitle>{t(`settingsCard.card.${id}`)}</CardTitle></CardHeader><CardContent className="space-y-4">
    {keys.map(field)}
    {id === "stock" && <p className="text-muted-foreground">{t("settingsCard.availabilityInStock")}</p>}
    {s.can_edit && Object.keys(changes).length > 0 && <form className="space-y-2" onSubmit={event => { event.preventDefault(); void save(); }}>
      <label className="block" htmlFor={reasonId}>{t("settingsCard.reason")}</label>
      <Textarea id={reasonId} rows={2} required maxLength={500} value={reason} disabled={pending} onChange={event => setReason(event.target.value)} />
      <div className="flex flex-wrap gap-2">
        <Button disabled={pending || !reason.trim()}>{t("settingsCard.save")}</Button>
        <Button type="button" variant="outline" disabled={pending} onClick={clear}>{t("settingsCard.cancel")}</Button>
      </div>
    </form>}
    {error && <p role="alert">{error}</p>}
  </CardContent></Card>;
}

const selectClass = "h-10 w-full rounded-md border border-input bg-background px-3 text-sm";

/** Consommation automatique propre à un article : elle prime sur la valeur de la société ; « par défaut » la retire. */
function ItemPolicyForm({ tenant, onSaved }: { tenant: string; onSaved: () => Promise<unknown> }) {
  const { t } = useTranslation("production");
  const catalog = useInventoryItemCatalog();
  const zone = useUnsavedZone();
  const [item, setItem] = useState("");
  const [mode, setMode] = useState<"default" | "on" | "off">("on");
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const items = (catalog.data ?? []).filter(i => ((i as { item_type?: string }).item_type ?? "stock") === "stock");
  async function apply() {
    setPending(true); setError("");
    try {
      await rpc(tenant, "item_policy", { item_id: item, backflush: mode === "default" ? null : mode === "on", reason: reason.trim() });
      setItem(""); setReason(""); zone.saved();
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
    <div className="sm:col-span-2"><Button disabled={pending || !item || !reason.trim()}>{t("settingsCard.itemPolicyApply")}</Button></div>
  </form>;
}
