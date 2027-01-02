import { localIsoDate } from "@/lib/locale-format";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Section } from "@/components/maintenance/common/lines";
import { FieldSelect, formatDate, formatMoney, LoadError } from "@/components/maintenance/MaintenanceCommon";
import { FormDialog, TextField } from "@/components/maintenance/MaintenanceForms";
import { useMaintenanceRead, useMaintenanceRun } from "@/hooks/use-maintenance";
import { CRITICALITY_LABEL, criticalityLabel, LEVEL_LABEL, parseAmount, personName, type Consequence, type Criticality, type MaintenanceEquipmentDetail } from "@/lib/maintenance";
import { CONSEQUENCES, criticalityOf, LEVELS, type ReliabilitySettings } from "@/lib/maintenance-reliability";
import { useTenantCurrency } from "@/hooks/use-tenant-currency";
import { tr } from "@/i18n";

const t = (key: string, values?: Record<string, unknown>) => tr(`maintenance:reliability.${key}`, values);

/** Criticité et valeur de remplacement de l'équipement (V487), dans sa fiche. */
export function CriticalitySection({ tenantId, detail, canEdit }: { tenantId: string; detail: MaintenanceEquipmentDetail; canEdit: boolean }) {
  const settings = useMaintenanceRead<ReliabilitySettings>(tenantId, "read_reliability_settings");
  const { run, busy } = useMaintenanceRun(tenantId);
  const [open, setOpen] = useState<"assess" | "value" | null>(null);
  const object = detail.object!, a = detail.assessment ?? null;
  const base = { equipment_id: detail.equipment.id, expected_version: object.version };
  const level = object.criticality;
  // Absente de la réponse : la personne n'a pas le droit de voir ce montant.
  const seesValue = "replacement_value" in object;
  const save = async (action: "assess_criticality" | "set_replacement_value", data: Record<string, unknown>, done: string) => {
    if (await run(action, { ...base, ...data }, done)) setOpen(null);
  };
  return <Section id="eam-sheet-criticality" title={t("section")} action={<div className="flex flex-wrap gap-2">
    <Button size="sm" variant="outline" disabled={!canEdit || busy || !settings.data} onClick={() => setOpen("assess")}>{t(a ? "reassess" : "assess")}</Button>
    {seesValue && <Button size="sm" variant="outline" disabled={!canEdit || busy} onClick={() => setOpen("value")}>{t("edit_value")}</Button>}
  </div>}>
    <LoadError query={settings} />
    <div className="space-y-2" data-testid="eam-criticality">
      <p><span className="font-medium">{tr("maintenance:master_data.criticite")} : {criticalityLabel(level)}</span>{" "}
        <span className="text-muted-foreground">{a ? t("assessed_by", { name: personName(a.assessed_by_name), date: formatDate(a.assessed_at) }) : level ? t("not_assessed") : t("not_classified")}</span></p>
      {a && <dl className="grid gap-x-6 gap-y-1 sm:grid-cols-2">{CONSEQUENCES.filter((k) => a[k]).map((k) => <div key={k}>
        <dt className="inline text-muted-foreground">{t(`consequence_${k}`)} : </dt><dd className="inline">{LEVEL_LABEL[a[k]!]}</dd></div>)}</dl>}
      {a?.note && <p className="text-muted-foreground">{a.note}</p>}
      {a && <Button size="sm" variant="ghost" className="-ml-3" disabled={!canEdit || busy} onClick={() => save("assess_criticality", { clear: true }, t("cleared"))}>{t("clear")}</Button>}
      {seesValue && <p><span className="font-medium">{t("replacement_value")} : {object.replacement_value == null ? "—" : formatMoney(object.replacement_value)}</span>
        {object.replacement_value_on && <span className="text-muted-foreground"> {t("value_on", { date: formatDate(object.replacement_value_on) })}</span>}</p>}
    </div>
    {open === "assess" && settings.data && <AssessDialog settings={settings.data} detail={detail} busy={busy} onClose={() => setOpen(null)}
      onSubmit={(data) => save("assess_criticality", data, t("assessed"))} />}
    {open === "value" && <ValueDialog value={object.replacement_value ?? null} on={object.replacement_value_on ?? ""} busy={busy} onClose={() => setOpen(null)}
      onSubmit={(data) => save("set_replacement_value", data, t("value_saved"))} />}
  </Section>;
}

function AssessDialog({ settings, detail, busy, onClose, onSubmit }: {
  settings: ReliabilitySettings; detail: MaintenanceEquipmentDetail; busy: boolean; onClose: () => void; onSubmit: (data: Record<string, unknown>) => void;
}) {
  const active = CONSEQUENCES.filter((k) => settings.criteria[k].active);
  const [answers, setAnswers] = useState<Partial<Record<Consequence, Criticality | "">>>(() => Object.fromEntries(active.map((k) => [k, detail.assessment?.[k] ?? ""])));
  const [note, setNote] = useState(detail.assessment?.note ?? "");
  const level = criticalityOf(answers, active);
  return <FormDialog title={t("assess_title", { code: detail.equipment.code })} busy={busy} canSubmit={level !== null} onClose={onClose}
    onSubmit={() => onSubmit({ ...answers, note: note.trim() || null })}>
    <p className="text-sm text-muted-foreground">{t("assess_help")}</p>
    {active.map((k) => <FieldSelect key={k} id={`eam-assess-${k}`} label={t(`consequence_${k}`)} value={answers[k] ?? ""} placeholder={tr("maintenance:equipment_sheet.choisir")}
      onChange={(v) => setAnswers((x) => ({ ...x, [k]: v as Criticality | "" }))}
      // La description de la société complète le niveau : deux personnes répondent alors la même chose.
      options={LEVELS.map((l) => ({ value: l, label: settings.criteria[k][l] ? `${LEVEL_LABEL[l]} : ${settings.criteria[k][l]}` : LEVEL_LABEL[l] }))} />)}
    <TextField id="eam-assess-note" label={t("note")} value={note} onChange={(v) => setNote(v.slice(0, 1000))} />
    <p className="text-sm font-medium" role="status">{level ? t("result", { level: CRITICALITY_LABEL[level] }) : t("result_pending")}</p>
  </FormDialog>;
}

function ValueDialog({ value, on, busy, onClose, onSubmit }: {
  value: number | null; on: string; busy: boolean; onClose: () => void; onSubmit: (data: Record<string, unknown>) => void;
}) {
  const currency = useTenantCurrency();
  const today = localIsoDate();
  const [text, setText] = useState(value == null ? "" : String(value).replace(".", ","));
  const [date, setDate] = useState(on || today);
  const amount = parseAmount(text), empty = text.trim() === "";
  return <FormDialog title={t("replacement_value")} busy={busy} canSubmit={empty ? value !== null : amount !== null && amount > 0 && date !== "" && date <= today} onClose={onClose}
    onSubmit={() => onSubmit(empty ? { value: null } : { value: amount, value_on: date })}>
    <p className="text-sm text-muted-foreground">{t("value_help")}</p>
    <TextField id="eam-replacement-value" label={t("value_field", { currency })} value={text} onChange={setText} />
    <TextField id="eam-replacement-date" label={t("value_date")} type="date" value={date} onChange={setDate} disabled={empty} />
  </FormDialog>;
}
