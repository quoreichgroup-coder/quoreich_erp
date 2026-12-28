import { useState } from "react";
import { ShieldAlert } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { DocumentPrintButtons } from "@/components/DocumentDetail";
import { LinesTable, Section } from "@/components/maintenance/common/lines";
import { FieldSelect, formatMoment, LoadError } from "@/components/maintenance/MaintenanceCommon";
import { FormDialog, TextField } from "@/components/maintenance/MaintenanceForms";
import { useAuth } from "@/contexts/AuthContext";
import { useMaintenanceRead, useMaintenanceRun } from "@/hooks/use-maintenance";
import { personName, toLocalInput, type MaintenanceOrder, type MaintenanceSetup, type MaintenanceWriteAction } from "@/lib/maintenance";
import {
  ENERGIES, defaultValidity, energyLabel, isOpen, lockStep, missingToIssue, permitBlock, permitDocument, permitStatusLabel,
  type Energy, type Permit, type PermitLock, type PermitsData, type PermitType,
} from "@/lib/maintenance-permits";
import { tr } from "@/i18n";

const t = (key: string, vars?: Record<string, unknown>) => tr(`maintenance:permits.${key}`, vars);

export const useOrderPermits = (tenantId: string, orderId: string) => useMaintenanceRead<PermitsData>(tenantId, "read_permits", { work_order_id: orderId });

/** Tant que le travail est interdit, le motif reste en tête de l'ordre. */
export function PermitBanner({ data, onOpen }: { data: PermitsData | undefined; onOpen: () => void }) {
  const why = permitBlock(data);
  if (!why) return null;
  return <div role="status" data-testid="eam-permit-banner" className="flex flex-wrap items-center gap-2 rounded-md border border-destructive/50 bg-destructive/5 p-3 text-sm">
    <ShieldAlert aria-hidden className="size-4 shrink-0 text-destructive" />
    <p className="min-w-0 flex-1"><span className="font-medium">{t("forbidden")}</span> {why}</p>
    <Button size="sm" variant="outline" className="max-md:min-h-11" onClick={onOpen}>{t("see")}</Button>
  </div>;
}

type Open = { kind: "new" } | { kind: "edit" | "issue" | "end"; permit: Permit } | { kind: "apply" | "remove"; permit: Permit; lock: PermitLock };

/** Permis de l'ordre : préparer, cadenasser, vérifier, autoriser, retirer, clore. Chaque carte montre ce qui reste à faire. */
export function OrderPermits({ tenantId, setup, order, data, query }: {
  tenantId: string; setup: MaintenanceSetup; order: MaintenanceOrder; data: PermitsData | undefined; query: Parameters<typeof LoadError>[0]["query"];
}) {
  const { user } = useAuth();
  const { run, busy } = useMaintenanceRun(tenantId);
  const [open, setOpen] = useState<Open | null>(null);
  const can = (code: string) => setup.permissions[`maintenance.${code}`] === true;
  const canPrepare = can("plan") || can("execute");
  const live = ["draft", "released", "in_progress"].includes(order.status);
  const types = (data?.types ?? []).filter((x) => x.active);
  const save = async (action: MaintenanceWriteAction, payload: Record<string, unknown>, done: string) => {
    if (await run(action, payload, done)) setOpen(null);
  };
  const base = (p: Permit) => ({ id: p.id, expected_version: p.version });
  const permits = [...(data?.permits ?? [])].sort((a, b) => Number(isOpen(b)) - Number(isOpen(a)) || b.number.localeCompare(a.number));

  return <Section title={t("title")} action={canPrepare && live && data?.enabled
    ? <Button size="sm" variant="outline" disabled={busy || types.length === 0} onClick={() => setOpen({ kind: "new" })}>{t("prepare")}</Button> : undefined}>
    <LoadError query={query} />
    <p className="mb-3 text-sm text-muted-foreground">{t("help")}</p>
    {data && permits.length === 0 && <p className="text-sm text-muted-foreground">{t("none")}</p>}
    <ul className="space-y-4" data-testid="eam-permits">{permits.map((p) => {
      const missing = isOpen(p) ? missingToIssue(p, order.status, data!.second_person, user?.id) : [];
      const locked = p.locks.some((l) => l.applied_at && !l.removed_at);
      return <li key={p.id} className="space-y-3 rounded-md border border-border p-3" data-testid="eam-permit">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="flex flex-wrap items-center gap-2 font-medium"><span className="font-mono text-sm">{p.number}</span> {p.type_name}
            <Badge variant={p.expired ? "destructive" : p.status === "issued" ? "default" : "outline"}>{permitStatusLabel(p)}</Badge></p>
          <DocumentPrintButtons testId="eam-permit-print" build={() => permitDocument(p)} />
        </div>
        <p className="text-sm text-muted-foreground">
          {t("prepared", { name: personName(p.prepared_by_name) })}
          {p.issued_at && ` · ${t("issued", { name: personName(p.issued_by_name), date: formatMoment(p.issued_at) })}`}
          {p.valid_to && ` · ${t("until", { date: formatMoment(p.valid_to) })}`}
          {p.closed_at && ` · ${t(p.status === "closed" ? "closed_by" : "cancelled_by", { name: personName(p.closed_by_name), date: formatMoment(p.closed_at) })}`}</p>
        <p className="whitespace-pre-line text-sm"><span className="font-medium">{t("hazards")} :</span> {p.hazards}</p>
        {p.precautions.length > 0 && <ul className="text-sm">{p.precautions.map((x) => <li key={x.label}>
          <span className={x.done ? "text-success" : "text-destructive"}>{t(x.done ? "done" : "todo")}</span> · {x.label}</li>)}</ul>}
        <LinesTable label={t("points")} empty={t("no_point")} columns={[{ label: t("point"), primary: true }, { label: t("lock_number"), whole: true }, { label: t("state") }, { label: t("action") }]}
          rows={p.locks.map((l) => {
            const step = lockStep(l, p.status);
            // Seul celui qui a posé le cadenas le retire ; le responsable peut le remplacer, avec un motif.
            const allowed = step === "remove" ? can("permit_issue") || (can("execute") && l.applied_by === user?.id) : can("execute");
            return { key: l.id, cells: [<>{l.seq}. {l.point}<div className="text-xs font-normal text-muted-foreground">{energyLabel(l.energy)}</div></>, l.lock_number ?? "—",
              <div className="text-xs" key="s">
                {l.applied_at ? <p>{t("applied_by", { name: personName(l.applied_by_name), date: formatMoment(l.applied_at) })}</p> : <p>{t("not_applied")}</p>}
                {l.applied_at && <p>{l.verified_at ? t("verified_by", { name: personName(l.verified_by_name), date: formatMoment(l.verified_at) }) : t("not_verified")}</p>}
                {l.removed_at && <p>{t("removed_by", { name: personName(l.removed_by_name), date: formatMoment(l.removed_at) })}{l.remove_reason ? ` : ${l.remove_reason}` : ""}</p>}
              </div>,
              step && allowed ? <Button key="a" size="sm" variant="outline" className="max-md:min-h-11" disabled={busy} aria-label={`${t(`step_${step}`)} ${l.seq}. ${l.point}`}
                onClick={() => {
                  if (step === "verify") void save("permit_lock_step", { ...base(p), lock_id: l.id, step }, t("done_verify"));
                  else if (step === "remove" && l.applied_by === user?.id) void save("permit_lock_step", { ...base(p), lock_id: l.id, step }, t("done_remove"));
                  else setOpen({ kind: step, permit: p, lock: l });
                }}>{t(`step_${step}`)}</Button> : "—"] };
          })} />
        {isOpen(p) && can("permit_issue") && missing.length > 0 && !(p.status === "issued" && !locked) && <p className="text-sm text-muted-foreground" data-testid="eam-permit-missing">{t("before_issue")} {missing.join(", ")}.</p>}
        {isOpen(p) && <div className="flex flex-wrap gap-2 max-md:[&>button]:min-h-11">
          {can("permit_issue") && live && <Button size="sm" variant={p.status === "draft" || p.expired ? "default" : "outline"} disabled={busy || missing.length > 0} onClick={() => setOpen({ kind: "issue", permit: p })}>{t(p.status === "draft" ? "issue" : "extend")}</Button>}
          {p.status === "draft" && canPrepare && <Button size="sm" variant="outline" disabled={busy} onClick={() => setOpen({ kind: "edit", permit: p })}>{t("edit")}</Button>}
          {(p.status === "draft" ? canPrepare : can("permit_issue")) && <Button size="sm" variant="outline" disabled={busy || locked} title={locked ? t("locks_first") : undefined}
            onClick={() => setOpen({ kind: "end", permit: p })}>{t(p.status === "draft" ? "cancel" : "close")}</Button>}
        </div>}
      </li>;
    })}</ul>
    {(open?.kind === "new" || open?.kind === "edit") && data && <PermitForm permit={open.kind === "edit" ? open.permit : null} types={types} required={data.required_type_id} busy={busy} onClose={() => setOpen(null)}
      onSubmit={(d) => save("save_permit", open.kind === "edit" ? { ...base(open.permit), ...d } : { work_order_id: order.id, ...d }, t("saved"))} />}
    {open?.kind === "issue" && <IssueForm permit={open.permit} busy={busy} onClose={() => setOpen(null)}
      onSubmit={(valid_to) => save("issue_permit", { ...base(open.permit), valid_to }, t(open.permit.status === "draft" ? "done_issue" : "done_extend"))} />}
    {open?.kind === "apply" && <OneField title={t("apply_title", { point: open.lock.point })} id="eam-permit-lock" label={t("lock_number")} help={t("apply_help")} max={60} submit={t("step_apply")} busy={busy} onClose={() => setOpen(null)}
      onSubmit={(lock_number) => save("permit_lock_step", { ...base(open.permit), lock_id: open.lock.id, step: "apply", lock_number }, t("done_apply"))} />}
    {open?.kind === "remove" && <OneField title={t("remove_title", { number: open.lock.lock_number })} id="eam-permit-reason" label={t("remove_reason")} help={t("remove_help", { name: personName(open.lock.applied_by_name) })} max={500} submit={t("step_remove")} busy={busy} onClose={() => setOpen(null)}
      onSubmit={(reason) => save("permit_lock_step", { ...base(open.permit), lock_id: open.lock.id, step: "remove", reason }, t("done_remove"))} />}
    {open?.kind === "end" && <OneField title={t(open.permit.status === "draft" ? "cancel_title" : "close_title", { number: open.permit.number })} id="eam-permit-note"
      label={t(open.permit.status === "draft" ? "cancel_reason" : "close_note")} help={t(open.permit.status === "draft" ? "cancel_help" : "close_help")} max={1000} optional={open.permit.status === "issued"}
      submit={t(open.permit.status === "draft" ? "cancel" : "close")} busy={busy} onClose={() => setOpen(null)}
      onSubmit={(note) => save("end_permit", { ...base(open.permit), ...(note ? { note } : {}) }, t(open.permit.status === "draft" ? "done_cancel" : "done_close"))} />}
  </Section>;
}

function OneField({ title, id, label, help, max, optional = false, submit, busy, onClose, onSubmit }: {
  title: string; id: string; label: string; help: string; max: number; optional?: boolean; submit: string; busy: boolean; onClose: () => void; onSubmit: (value: string) => void;
}) {
  const [value, setValue] = useState("");
  return <FormDialog title={title} busy={busy} canSubmit={(optional || value.trim() !== "") && value.length <= max} onClose={onClose} onSubmit={() => onSubmit(value.trim())} submitLabel={submit}>
    <TextField id={id} label={label} value={value} onChange={setValue} required={!optional} />
    <p className="text-xs text-muted-foreground">{help}</p>
  </FormDialog>;
}

function IssueForm({ permit, busy, onClose, onSubmit }: { permit: Permit; busy: boolean; onClose: () => void; onSubmit: (validTo: string) => void }) {
  const [value, setValue] = useState(() => toLocalInput(defaultValidity(new Date(), permit.max_hours).toISOString()));
  const at = value ? new Date(value).getTime() : NaN;
  const tooLong = permit.max_hours != null && at > Date.now() + permit.max_hours * 36e5 + 6e4;
  return <FormDialog title={t(permit.status === "draft" ? "issue_title" : "extend_title", { number: permit.number })} busy={busy} canSubmit={at > Date.now() && !tooLong}
    onClose={onClose} onSubmit={() => onSubmit(new Date(value).toISOString())} submitLabel={t(permit.status === "draft" ? "issue" : "extend")}>
    <p className="text-sm">{t("issue_help")}</p>
    <TextField id="eam-permit-until" type="datetime-local" label={t("valid_to")} value={value} onChange={setValue} required />
    {permit.max_hours != null && <p className={tooLong ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>{t("max_hours_hint", { n: permit.max_hours })}</p>}
  </FormDialog>;
}

type Point = { key: string; id?: string; energy: Energy; point: string; frozen: boolean };

function PermitForm({ permit, types, required, busy, onClose, onSubmit }: {
  permit: Permit | null; types: PermitType[]; required: string | null; busy: boolean; onClose: () => void; onSubmit: (data: Record<string, unknown>) => void;
}) {
  const first = types.find((x) => x.id === required) ?? types[0];
  const [typeId, setTypeId] = useState(permit?.type_id ?? first?.id ?? "");
  const type = types.find((x) => x.id === typeId);
  const isolation = permit ? permit.requires_isolation : type?.requires_isolation === true;
  const [hazards, setHazards] = useState(permit?.hazards ?? "");
  const [checks, setChecks] = useState(permit?.precautions ?? (first?.precautions ?? []).map((label) => ({ label, done: false })));
  const blank = (): Point => ({ key: crypto.randomUUID(), energy: "electrical", point: "", frozen: false });
  const [points, setPoints] = useState<Point[]>(() => permit ? permit.locks.map((l) => ({ key: l.id, id: l.id, energy: l.energy, point: l.point, frozen: Boolean(l.applied_at) }))
    : first?.requires_isolation ? [blank()] : []);
  const change = (id: string) => {
    const next = types.find((x) => x.id === id);
    setTypeId(id);
    setChecks((next?.precautions ?? []).map((label) => ({ label, done: false })));
    if (next?.requires_isolation && points.length === 0) setPoints([blank()]);
  };
  const edit = (key: string, patch: Partial<Point>) => setPoints((all) => all.map((x) => (x.key === key ? { ...x, ...patch } : x)));
  const valid = typeId !== "" && hazards.trim() !== "" && points.every((x) => x.point.trim() !== "") && (!isolation || points.length > 0);
  return <FormDialog title={permit ? t("edit_title", { number: permit.number }) : t("prepare")} busy={busy} canSubmit={valid} onClose={onClose}
    onSubmit={() => onSubmit({ ...(permit ? {} : { type_id: typeId }), hazards: hazards.trim(), precautions: checks,
      points: points.map((x) => ({ ...(x.id ? { id: x.id } : {}), energy: x.energy, point: x.point.trim() })) })}>
    <FieldSelect id="eam-permit-type" label={t("type")} value={typeId} onChange={change} disabled={Boolean(permit)}
      options={permit ? [{ value: permit.type_id, label: permit.type_name }] : types.map((x) => ({ value: x.id, label: x.name }))} />
    <div className="space-y-1"><Label htmlFor="eam-permit-hazards">{t("hazards")} *</Label>
      <Textarea id="eam-permit-hazards" value={hazards} maxLength={2000} rows={2} placeholder={t("hazards_example")} onChange={(e) => setHazards(e.target.value)} /></div>
    {checks.length > 0 && <fieldset className="space-y-1 rounded-md border border-border p-3"><legend className="px-1 text-sm font-medium">{t("precautions")}</legend>
      <p className="text-xs text-muted-foreground">{t("precautions_help")}</p>
      {checks.map((x, i) => <div key={x.label} className="flex min-h-9 items-center gap-2 max-md:min-h-11"><Checkbox id={`eam-permit-check-${i}`} checked={x.done}
        onCheckedChange={(on) => setChecks((all) => all.map((y, j) => (j === i ? { ...y, done: on === true } : y)))} />
        <Label htmlFor={`eam-permit-check-${i}`} className="font-normal">{x.label}</Label></div>)}</fieldset>}
    <fieldset className="space-y-3 rounded-md border border-border p-3"><legend className="px-1 text-sm font-medium">{t("points")}{isolation ? " *" : ""}</legend>
      <p className="text-xs text-muted-foreground">{t("points_help")}</p>
      {points.map((x, i) => <div key={x.key} className="grid gap-2 sm:grid-cols-[10rem_1fr_auto] sm:items-end">
        <FieldSelect id={`eam-permit-energy-${i}`} label={t("energy")} value={x.energy} disabled={x.frozen} onChange={(v) => edit(x.key, { energy: v as Energy })}
          options={ENERGIES.map((e) => ({ value: e, label: energyLabel(e) }))} />
        <TextField id={`eam-permit-point-${i}`} label={t("point")} value={x.point} disabled={x.frozen} placeholder={t("point_example")} onChange={(v) => edit(x.key, { point: v })} required />
        <Button type="button" variant="ghost" size="sm" className="max-md:min-h-11" disabled={x.frozen} aria-label={t("remove_point_n", { n: i + 1 })}
          onClick={() => setPoints((all) => all.filter((y) => y.key !== x.key))}>{t("remove_point")}</Button>
      </div>)}
      <Button type="button" variant="outline" size="sm" className="max-md:min-h-11" disabled={points.length >= 50} onClick={() => setPoints((all) => [...all, blank()])}>{t("add_point")}</Button>
    </fieldset>
  </FormDialog>;
}
