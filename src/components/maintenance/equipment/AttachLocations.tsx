import { useState } from "react";
import { FieldSelect } from "@/components/maintenance/MaintenanceCommon";
import { SidePanel } from "@/components/maintenance/MaintenanceForms";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { tr } from "@/i18n";
import { attachable, levelsSummary, type CodeStructure } from "@/lib/code-structures";
import type { MaintenanceLocation } from "@/lib/maintenance";

const t = (key: string, values?: Record<string, unknown>) => tr(`maintenance:location_attach.${key}`, values);

/** V790 : fait entrer les emplacements à code libre dans une structure. Aucun code ne change ; ceux qui ne s'y prêtent pas disent pourquoi. */
export function AttachLocations({ structures, locations, busy, onClose, onSubmit }: {
  structures: CodeStructure[]; locations: MaintenanceLocation[]; busy: boolean; onClose: () => void; onSubmit: (data: { structure_id: string; ids: string[] }) => void;
}) {
  const [id, setId] = useState((structures.find((s) => s.is_default) ?? structures[0]).id);
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const structure = structures.find((s) => s.id === id)!;
  const { ready, refused } = attachable(structure, locations);
  const ids = ready.filter((l) => !off.has(l.id)).map((l) => l.id);
  return <SidePanel busy={busy} onClose={onClose} title={t("title")} testId="eam-attach-locations"
    footer={<Button disabled={busy || ids.length === 0 || ids.length > 5000} onClick={() => onSubmit({ structure_id: id, ids })}>{t("submit", { count: ids.length })}</Button>}>
    <p className="text-sm text-muted-foreground">{t("help")}</p>
    <FieldSelect id="eam-attach-structure" label={tr("maintenance:master_data.structure_codification")} value={id} onChange={(v) => { setId(v); setOff(new Set()); }}
      options={structures.map((s) => ({ value: s.id, label: `${s.code} — ${s.label} (${s.edit_mask})` }))} />
    <p className="text-xs text-muted-foreground">{tr("maintenance:master_data.niveaux", { levels: levelsSummary(structure) })}</p>
    <h3 className="text-sm font-semibold">{t("ready", { count: ready.length })}</h3>
    {ready.length === 0 && <p className="text-sm text-muted-foreground">{t("none")}</p>}
    <ul>{ready.map((l) => <li key={l.id}><label className="flex items-center gap-2 py-1 text-sm max-md:min-h-11">
      <Checkbox checked={!off.has(l.id)} disabled={busy} onCheckedChange={() => setOff((o) => { const n = new Set(o); if (!n.delete(l.id)) n.add(l.id); return n; })} />
      <span className="min-w-0 break-words"><span className="font-mono">{l.code}</span> — {l.name}</span></label></li>)}</ul>
    {refused.length > 0 && <details><summary className="cursor-pointer py-2 text-sm font-semibold">{t("refused", { count: refused.length })}</summary>
      <ul className="space-y-1 text-sm">{refused.map(({ location: l, reason }) => <li key={l.id} className="break-words"><span className="font-mono">{l.code}</span> : {t(`reasons.${reason}`)}</li>)}</ul></details>}
  </SidePanel>;
}
