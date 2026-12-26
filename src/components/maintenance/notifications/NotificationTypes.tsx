import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { FieldSelect, LoadError } from "@/components/maintenance/MaintenanceCommon";
import { FormDialog, TextField } from "@/components/maintenance/MaintenanceForms";
import { PRIORITIES, useRun } from "@/components/maintenance/common/lists";
import { useMaintenanceRead } from "@/hooks/use-maintenance";
import {
  NOTICE_FIELDS, PRIORITY_LABEL, type NoticeField, type MaintenanceNotificationType, type MaintenanceOrderType, type MaintenancePriority, type MaintenancePriorityDelay,
  type MaintenanceSetup, type NotificationCategory, type NotificationTypesData,
} from "@/lib/maintenance";
import { tr } from "@/i18n";

const CATEGORIES: NotificationCategory[] = ["request", "malfunction", "activity"];
const ORDER_TYPES: MaintenanceOrderType[] = ["corrective", "preventive", "inspection"];
export const categoryLabel = (c: NotificationCategory) => tr(`maintenance:notice_types.category_${c}`);
const orderTypeLabel = (t: MaintenanceOrderType | null) => (t ? tr(`maintenance:notice_types.order_${t}`) : tr("maintenance:notice_types.order_type_none"));

/** Types d'avis et délais par priorité de la société (V466). */
export function useNotificationTypes(tenantId: string) {
  return useMaintenanceRead<NotificationTypesData>(tenantId, "read_notification_types");
}

/**
 * Paramètres de la gestion des avis : types (nature, type d'ordre proposé, clôture avec l'ordre) et délais par priorité.
 * Rien n'est imposé : la société modifie les trois types de départ, et aucun délai n'existe tant qu'elle n'en saisit pas.
 */
export function NotificationTypesSettings({ tenantId, setup }: { tenantId: string; setup: MaintenanceSetup }) {
  const query = useNotificationTypes(tenantId);
  const { run, busy } = useRun(tenantId);
  const canEdit = setup.permissions["maintenance.settings"] === true;
  const [editing, setEditing] = useState<MaintenanceNotificationType | "new" | null>(null);
  const types = query.data?.types ?? [];
  const delays = query.data?.delays ?? [];

  return <Card className="lg:col-span-2" data-testid="eam-notice-types">
    <CardHeader className="flex flex-row items-center justify-between gap-2">
      <CardTitle>{tr("maintenance:notice_types.title")}</CardTitle>
      <Button size="sm" disabled={!canEdit || busy} onClick={() => setEditing("new")}>{tr("maintenance:notice_types.add")}</Button>
    </CardHeader>
    <CardContent className="space-y-4">
      <p className="text-sm text-muted-foreground">{tr("maintenance:notice_types.hint")}</p>
      {!canEdit && <p className="text-sm text-muted-foreground">{tr("maintenance:advanced_settings.le_droit_parametrer_la_maintenance_est_requis")}</p>}
      <LoadError query={query} />
      <div className="overflow-x-auto">
        <Table aria-label={tr("maintenance:notice_types.title")} mobileColumns={[{ label: tr("maintenance:notice_types.code") },
          { label: tr("maintenance:notice_types.name"), kind: "primary" }, { label: tr("maintenance:notice_types.category") },
          { label: tr("maintenance:notice_types.order_type") }, { label: tr("maintenance:notice_types.closing") },
          { label: tr("maintenance:notice_types.state") }, { label: tr("maintenance:notice_types.modify"), kind: "actions" }]}>
          <TableHeader><TableRow>
            <TableHead>{tr("maintenance:notice_types.code")}</TableHead><TableHead>{tr("maintenance:notice_types.name")}</TableHead>
            <TableHead>{tr("maintenance:notice_types.category")}</TableHead><TableHead>{tr("maintenance:notice_types.order_type")}</TableHead>
            <TableHead>{tr("maintenance:notice_types.closing")}</TableHead><TableHead>{tr("maintenance:notice_types.state")}</TableHead>
            <TableHead className="md:text-right">{tr("maintenance:notice_types.modify")}</TableHead>
          </TableRow></TableHeader>
          <TableBody>
            {types.map((t) => <TableRow key={t.id}>
              <TableCell className="font-mono text-xs">{t.code}</TableCell>
              <TableCell>{t.name}
                {(t.required_fields ?? []).length > 0 && <div className="text-xs text-muted-foreground">
                  {tr(`maintenance:notice_types.expected_${t.required_mode ?? "warn"}`, { fields: NOTICE_FIELDS.filter((f) => t.required_fields?.includes(f)).map((f) => tr(`maintenance:notice_types.need_${f}`)).join(", ") })}</div>}</TableCell>
              <TableCell>{categoryLabel(t.category)}</TableCell>
              <TableCell>{orderTypeLabel(t.default_order_type)}</TableCell>
              <TableCell>{t.closes_with_order ? tr("maintenance:notice_types.with_order") : tr("maintenance:notice_types.by_hand")}</TableCell>
              <TableCell><div className="flex flex-wrap gap-1">
                <Badge variant="outline">{t.active ? tr("maintenance:notice_types.active") : tr("maintenance:notice_types.inactive")}</Badge>
                {t.is_default && <Badge variant="outline">{tr("maintenance:notice_types.default_badge")}</Badge>}
              </div></TableCell>
              <TableCell className="md:text-right"><Button size="sm" variant="outline" disabled={!canEdit || busy}
                onClick={() => setEditing(t)}>{tr("maintenance:notice_types.modify")}</Button></TableCell>
            </TableRow>)}
            {query.isSuccess && types.length === 0 && <TableRow><TableCell colSpan={7} className="text-center text-muted-foreground">
              {tr("maintenance:notice_types.none")}</TableCell></TableRow>}
          </TableBody>
        </Table>
      </div>

      <div className="space-y-2" data-testid="eam-priority-delays">
        <h3 className="text-sm font-semibold">{tr("maintenance:notice_types.delays_title")}</h3>
        <p className="text-sm text-muted-foreground">{tr("maintenance:notice_types.delays_hint")}</p>
        <div className="grid gap-2 sm:grid-cols-2">
          {PRIORITIES.map((p) => <DelayRow key={`${p.value}:${delays.find((d) => d.priority === p.value)?.version ?? 0}`}
            priority={p.value as MaintenancePriority} delay={delays.find((d) => d.priority === p.value)} disabled={!canEdit || busy}
            onSave={(data) => run("save_priority_delay", data, tr("maintenance:notice_types.delay_saved"))} />)}
        </div>
      </div>
    </CardContent>
    {editing && <TypeDialog type={editing === "new" ? null : editing} busy={busy} onClose={() => setEditing(null)}
      onSubmit={async (data) => { if (await run("save_notification_type", data, tr("maintenance:notice_types.saved"))) setEditing(null); }} />}
  </Card>;
}

const DAYS = /^\d{1,4}$/;

function DelayRow({ priority, delay, disabled, onSave }: {
  priority: MaintenancePriority; delay: MaintenancePriorityDelay | undefined; disabled: boolean;
  onSave: (data: Record<string, unknown>) => void;
}) {
  const [start, setStart] = useState(delay?.start_days == null ? "" : String(delay.start_days));
  const [end, setEnd] = useState(delay?.end_days == null ? "" : String(delay.end_days));
  const valid = (start === "" || DAYS.test(start)) && (end === "" || DAYS.test(end))
    && (start === "" || end === "" || Number(end) >= Number(start));
  const changed = start !== (delay?.start_days == null ? "" : String(delay.start_days)) || end !== (delay?.end_days == null ? "" : String(delay.end_days));
  const label = PRIORITY_LABEL[priority];
  return <div className="flex flex-wrap items-end gap-2 rounded-md border border-border p-2">
    <span className="w-full text-sm font-medium">{label}</span>
    <div className="space-y-1"><Label htmlFor={`eam-delay-start-${priority}`} className="text-xs">{tr("maintenance:notice_types.start_days")}</Label>
      <Input id={`eam-delay-start-${priority}`} inputMode="numeric" className="h-9 w-28" value={start} disabled={disabled}
        aria-label={tr("maintenance:notice_types.start_days_of", { priority: label })} onChange={(e) => setStart(e.target.value.trim())} /></div>
    <div className="space-y-1"><Label htmlFor={`eam-delay-end-${priority}`} className="text-xs">{tr("maintenance:notice_types.end_days")}</Label>
      <Input id={`eam-delay-end-${priority}`} inputMode="numeric" className="h-9 w-28" value={end} disabled={disabled}
        aria-label={tr("maintenance:notice_types.end_days_of", { priority: label })} onChange={(e) => setEnd(e.target.value.trim())} /></div>
    <Button size="sm" variant="outline" disabled={disabled || !valid || !changed} data-testid={`eam-delay-save-${priority}`}
      onClick={() => onSave({ priority, start_days: start === "" ? null : Number(start), end_days: end === "" ? null : Number(end),
        ...(delay ? { expected_version: delay.version } : {}) })}>{tr("maintenance:notice_types.save")}</Button>
  </div>;
}

function TypeDialog({ type, busy, onClose, onSubmit }: {
  type: MaintenanceNotificationType | null; busy: boolean; onClose: () => void; onSubmit: (data: Record<string, unknown>) => void;
}) {
  const [code, setCode] = useState(type?.code ?? "");
  const [name, setName] = useState(type?.name ?? "");
  const [category, setCategory] = useState<NotificationCategory>(type?.category ?? "request");
  const [orderType, setOrderType] = useState<string>(type ? type.default_order_type ?? "" : "corrective");
  const [breakdown, setBreakdown] = useState(type?.breakdown_default ?? false);
  const [closes, setCloses] = useState(type?.closes_with_order ?? true);
  const [isDefault, setIsDefault] = useState(type?.is_default ?? false);
  const [active, setActive] = useState(type?.active ?? true);
  const [sort, setSort] = useState(String(type?.sort_order ?? 0));
  const [fields, setFields] = useState<NoticeField[]>(type?.required_fields ?? []);
  const [mode, setMode] = useState<string>(type?.required_mode ?? "warn");
  const frozen = type?.used === true;
  const codeOk = /^[A-Za-z0-9_]{1,10}$/.test(code.trim());
  const valid = codeOk && name.trim() !== "" && DAYS.test(sort) && (!isDefault || active);
  return <FormDialog title={type ? tr("maintenance:notice_types.edit", { code: type.code }) : tr("maintenance:notice_types.create")}
    busy={busy} canSubmit={valid} onClose={onClose} onSubmit={() => onSubmit({
      ...(type ? { id: type.id, expected_version: type.version } : {}),
      code: code.trim().toUpperCase(), name: name.trim(), category, default_order_type: orderType || null,
      breakdown_default: category === "malfunction" && breakdown, closes_with_order: closes, is_default: isDefault, active,
      sort_order: Number(sort), required_fields: fields, required_mode: mode,
    })}>
    {frozen && <p className="text-xs text-muted-foreground">{tr("maintenance:notice_types.used_hint")}</p>}
    <div className="grid gap-3 sm:grid-cols-2">
      <TextField id="eam-type-code" label={tr("maintenance:notice_types.code")} value={code} onChange={setCode} required disabled={frozen} />
      <TextField id="eam-type-sort" label={tr("maintenance:notice_types.sort_order")} value={sort} onChange={setSort} />
    </div>
    <TextField id="eam-type-name" label={tr("maintenance:notice_types.name")} value={name} onChange={setName} required />
    <FieldSelect id="eam-type-category" label={tr("maintenance:notice_types.category")} value={category} disabled={frozen}
      onChange={(v) => setCategory(v as NotificationCategory)} options={CATEGORIES.map((c) => ({ value: c, label: categoryLabel(c) }))} />
    <FieldSelect id="eam-type-order-type" label={tr("maintenance:notice_types.order_type")} value={orderType} onChange={setOrderType}
      placeholder={tr("maintenance:notice_types.order_type_none")}
      options={ORDER_TYPES.map((t) => ({ value: t, label: orderTypeLabel(t) }))} />
    {category === "malfunction" && <div className="flex items-center gap-2"><Switch id="eam-type-breakdown" checked={breakdown} onCheckedChange={setBreakdown} />
      <Label htmlFor="eam-type-breakdown">{tr("maintenance:notice_types.breakdown_default")}</Label></div>}
    <fieldset className="space-y-2 rounded-md border border-border p-3" data-testid="eam-type-expected">
      <legend className="px-1 text-sm font-medium">{tr("maintenance:notice_types.expected_title")}</legend>
      <p className="text-xs text-muted-foreground">{tr("maintenance:notice_types.expected_hint")}</p>
      <div className="grid gap-2 sm:grid-cols-2">{NOTICE_FIELDS.map((f) => <div key={f} className="flex items-center gap-2">
        <Checkbox id={`eam-type-need-${f}`} checked={fields.includes(f)}
          onCheckedChange={(on) => setFields(on === true ? [...fields, f] : fields.filter((x) => x !== f))} />
        <Label htmlFor={`eam-type-need-${f}`} className="font-normal first-letter:uppercase">{tr(`maintenance:notice_types.need_${f}`)}</Label></div>)}</div>
      {fields.length > 0 && <FieldSelect id="eam-type-mode" label={tr("maintenance:notice_types.expected_mode")} value={mode} onChange={setMode}
        options={["warn", "block"].map((m) => ({ value: m, label: tr(`maintenance:notice_types.mode_${m}`) }))} />}
    </fieldset>
    <div className="flex items-center gap-2"><Switch id="eam-type-closes" checked={closes} onCheckedChange={setCloses} />
      <Label htmlFor="eam-type-closes">{tr("maintenance:notice_types.closes_with_order")}</Label></div>
    <div className="flex items-center gap-2"><Switch id="eam-type-default" checked={isDefault} onCheckedChange={setIsDefault} />
      <Label htmlFor="eam-type-default">{tr("maintenance:notice_types.is_default")}</Label></div>
    <div className="flex items-center gap-2"><Switch id="eam-type-active" checked={active} onCheckedChange={setActive} />
      <Label htmlFor="eam-type-active">{tr("maintenance:notice_types.active")}</Label></div>
  </FormDialog>;
}
