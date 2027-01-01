import { useState } from "react";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SidePanelContent } from "@/components/ui/side-panel";
import { useSaveCodeStructure, type StructureInput } from "@/hooks/use-code-structures";
import {
  composeLevels, LEVEL_ROLES, levelExamples, newLevel, SEPARATORS, structureIssue, suggestLevelEnds, toLevels,
  type CodeStructure, type LevelDraft, type LevelKind, type LevelRole, type MachinePlaceRule, type MachineType,
} from "@/lib/code-structures";

/*
 * Structure normalisée (V790) : un modèle, puis un niveau par ligne. Le masque et les positions se calculent ; l'aperçu
 * montre le code obtenu à chaque niveau. Forme et niveaux figés dès le premier usage, libellés et règles modifiables.
 */
type Kind = CodeStructure["object_kind"];
type Model = "simple" | "industry" | "custom";
const MODELS: Record<Model, [LevelRole, string][]> = {
  simple: [["site", "XXX"], ["area", "XXX"], ["position", "AANNN"]],
  industry: [["site", "XXX"], ["plant", "XXX"], ["area", "XXX"], ["system", "XXX"], ["position", "AANNN"]],
  custom: [["site", "XXX"]],
};
const MACHINES = ["CR", "BR", "CV", "PU", "MO", "RE", "VE", "CP", "GE", "TR"];
const select = "flex h-9 w-full rounded-md border border-input bg-background px-2 text-sm max-md:h-11 disabled:opacity-50";

export function CodeStructureEditor({ structure, all, onClose }: { structure?: CodeStructure; all: CodeStructure[]; onClose: () => void }) {
  const { t } = useTranslation("settings");
  const save = useSaveCodeStructure();
  const e = (key: string, values?: Record<string, unknown>) => t(`structures.editor.${key}`, values ?? {});
  const fromModel = (model: Model) => MODELS[model].map(([role, mask]) => newLevel(e(`roles.${role}`), role, mask));
  const freeCode = (base: string, kind: Kind) => {
    const taken = new Set(all.filter((s) => s.object_kind === kind).map((s) => s.code));
    let code = base;
    for (let n = 2; taken.has(code); n += 1) code = `${base}_${n}`;
    return code;
  };
  const [kind, setKind] = useState<Kind>(structure?.object_kind ?? "functional_location");
  const [model, setModel] = useState<Model>("industry");
  const [code, setCode] = useState(structure?.code ?? freeCode(e("models.industry.code"), "functional_location"));
  const [label, setLabel] = useState(structure?.label ?? e("models.industry.name"));
  const [levels, setLevels] = useState<LevelDraft[]>(() => structure ? toLevels(structure) : fromModel("industry"));
  // Masque tapé à la main : gardé tel quel tant qu'aucun niveau n'est retouché.
  const [typedMask, setTypedMask] = useState<string | null>(null);
  const [isDefault, setIsDefault] = useState(structure?.is_default ?? !all.some((s) => s.object_kind === "functional_location"));
  const [active, setActive] = useState(structure?.active ?? true);
  const [rule, setRule] = useState<MachinePlaceRule>(structure?.machine_place_rule ?? "warn");
  const [single, setSingle] = useState(structure?.single_machine ?? false);
  const [machines, setMachines] = useState<MachineType[]>(() => structure ? structure.machine_types ?? []
    : MACHINES.map((m) => ({ code: m, label: e(`machines.${m}`) })));
  const locked = Boolean(structure?.used), busy = save.isPending, place = kind === "functional_location";

  const shape = composeLevels(levels);
  const input: StructureInput = {
    ...shape, ...(structure && locked ? { edit_mask: structure.edit_mask, level_ends: structure.level_ends } : {}),
    id: structure?.id, object_kind: kind, code, label: label.trim(), is_default: isDefault, active,
    level_roles: place ? shape.level_roles : null, machine_place_rule: rule, single_machine: single, machine_types: place ? machines : [],
  };
  const mask = typedMask ?? input.edit_mask;
  const issue = mask !== input.edit_mask ? "mask" : structureIssue(input) ?? (label.trim() ? null : "label");
  const examples = levelExamples(levels, place ? machines : []);

  const change = (i: number, patch: Partial<LevelDraft>) => { setTypedMask(null); setLevels(levels.map((l, k) => k === i ? { ...l, ...patch } : l)); };
  const move = (i: number, by: number) => {
    const next = [...levels]; [next[i], next[i + by]] = [next[i + by], next[i]];
    setTypedMask(null); setLevels(next);
  };
  const choose = (next: Model) => {
    setModel(next); setTypedMask(null); setLevels(fromModel(next));
    setCode(freeCode(e(`models.${next}.code`), "functional_location")); setLabel(e(`models.${next}.name`));
  };
  const chooseKind = (next: Kind) => {
    setKind(next); setTypedMask(null);
    if (next === "functional_location") { choose("industry"); return; }
    setLevels([newLevel(e("bins.aisle"), "", "A"), newLevel(e("bins.bay"), "", "NN"), newLevel(e("bins.level"), "", "NN")]);
    setCode(freeCode(e("bins.code"), next)); setLabel(e("bins.name")); setIsDefault(!all.some((s) => s.object_kind === next));
  };
  const typeMask = (value: string) => {
    const next = value.toUpperCase();
    setTypedMask(next);
    const ends = suggestLevelEnds(next);
    if (ends.length) setLevels(toLevels({ edit_mask: next, level_ends: ends, level_names: ends.map((_, i) => levels[i]?.name ?? ""),
      level_roles: ends.map((_, i) => levels[i]?.role ?? "") as LevelRole[] }));
  };
  const size = (i: number, key: "length" | "digits", text: string) => <div className="space-y-1">
    <Label htmlFor={`level-${i}-${key}`}>{text}</Label>
    <Input id={`level-${i}-${key}`} type="number" min={1} max={20} inputMode="numeric" value={levels[i][key]} disabled={locked || busy} className="max-md:h-11"
      onChange={(ev) => change(i, { [key]: Math.min(20, Math.max(1, Math.trunc(Number(ev.target.value)) || 1)) })} /></div>;

  return <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
    <SidePanelContent size="document" data-testid="structure-editor">
      <DialogHeader><DialogTitle>{structure ? t("structures.editTitle", { code: structure.code }) : t("structures.newTitle")}</DialogTitle></DialogHeader>
      <div className="space-y-5">
        {locked && <p className="rounded-md border bg-muted/40 p-3 text-sm">{t("structures.locked")}</p>}
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="space-y-1"><Label htmlFor="structure-kind">{t("structures.fields.kind")}</Label>
            <select id="structure-kind" className={select} value={kind} disabled={Boolean(structure) || busy} onChange={(ev) => chooseKind(ev.target.value as Kind)}>
              <option value="functional_location">{t("structures.kinds.functional_location")}</option>
              <option value="warehouse_bin">{t("structures.kinds.warehouse_bin")}</option></select></div>
          <div className="space-y-1"><Label htmlFor="structure-code">{t("structures.fields.code")}</Label>
            <Input id="structure-code" value={code} maxLength={20} disabled={Boolean(structure) || busy} className="font-mono max-md:h-11" onChange={(ev) => setCode(ev.target.value.toUpperCase())} /></div>
          <div className="space-y-1"><Label htmlFor="structure-label">{t("structures.fields.label")}</Label>
            <Input id="structure-label" value={label} maxLength={200} disabled={busy} className="max-md:h-11" onChange={(ev) => setLabel(ev.target.value)} /></div>
        </div>

        {!structure && place && <fieldset className="space-y-2"><legend className="text-sm font-medium">{e("model")}</legend>
          <div className="grid gap-2 sm:grid-cols-3">{(Object.keys(MODELS) as Model[]).map((m) => <label key={m}
            className="flex cursor-pointer items-start gap-2 rounded-md border p-3 has-[:checked]:border-primary has-[:checked]:bg-primary/5">
            <input type="radio" name="structure-model" className="mt-1" checked={model === m} onChange={() => choose(m)} />
            <span><span className="block font-medium">{e(`models.${m}.name`)}</span><span className="block text-xs text-muted-foreground">{e(`models.${m}.help`)}</span></span></label>)}</div>
        </fieldset>}

        <section className="space-y-2" aria-labelledby="structure-preview"><h3 id="structure-preview" className="text-sm font-medium">{e("preview")}</h3>
          <ol className="space-y-1 rounded-md border bg-muted/30 p-3" data-testid="structure-preview">{levels.map((l, i) =>
            <li key={i} className="flex flex-wrap items-baseline gap-x-3" style={{ paddingLeft: `${Math.min(i, 5) * 0.75}rem` }}>
              <span className="break-all font-mono">{examples[i]}</span><span className="text-xs text-muted-foreground">{l.name || "—"}</span></li>)}</ol>
          <p className="text-xs text-muted-foreground">{e("total", { count: input.edit_mask.length })}</p></section>

        <section className="space-y-2"><h3 className="text-sm font-medium">{e("levels")}</h3>
          <ul className="space-y-3">{levels.map((l, i) => <li key={i} data-testid="structure-level"><fieldset className="grid gap-3 rounded-md border p-3 sm:grid-cols-2 lg:grid-cols-4">
            <legend className="px-1 text-xs font-medium">{e("level", { n: i + 1 })}</legend>
            <div className="space-y-1"><Label htmlFor={`level-${i}-name`}>{e("name")}</Label>
              <Input id={`level-${i}-name`} value={l.name} maxLength={60} disabled={busy} className="max-md:h-11" onChange={(ev) => setLevels(levels.map((x, k) => k === i ? { ...x, name: ev.target.value } : x))} /></div>
            {place && <div className="space-y-1"><Label htmlFor={`level-${i}-role`}>{e("role")}</Label>
              <select id={`level-${i}-role`} className={select} value={l.role} disabled={busy} onChange={(ev) => setLevels(levels.map((x, k) => k === i ? { ...x, role: ev.target.value as LevelRole | "" } : x))}>
                <option value="">{e("no_role")}</option>{LEVEL_ROLES.map((r) => <option key={r} value={r}>{e(`roles.${r}`)}</option>)}</select></div>}
            <div className="space-y-1"><Label htmlFor={`level-${i}-kind`}>{e("content")}</Label>
              <select id={`level-${i}-kind`} className={select} value={l.kind} disabled={locked || busy} onChange={(ev) => change(i, { kind: ev.target.value as LevelKind, ...(ev.target.value === "AN" ? { length: Math.min(l.length, 2) } : {}) })}>
                {(["X", "A", "N", "AN"] as const).map((k) => <option key={k} value={k}>{e(`kinds.${k}`)}</option>)}
                {l.kind === "raw" && <option value="raw">{e("kinds.raw", { mask: l.raw })}</option>}</select></div>
            {l.kind !== "raw" && <div className="grid grid-cols-2 gap-2">{size(i, "length", e(l.kind === "AN" ? "letters" : "length"))}{l.kind === "AN" && size(i, "digits", e("digits"))}</div>}
            {i > 0 && <div className="space-y-1"><Label htmlFor={`level-${i}-separator`}>{e("separator")}</Label>
              <select id={`level-${i}-separator`} className={select} value={l.separator} disabled={locked || busy} onChange={(ev) => change(i, { separator: ev.target.value })}>
                <option value="">{e("none")}</option>{[...new Set([...SEPARATORS, l.separator].filter(Boolean))].map((x) => <option key={x} value={x}>{x}</option>)}</select></div>}
            {!locked && <div className="flex items-end gap-1 lg:col-start-4 lg:justify-end">
              <Button type="button" variant="ghost" size="icon" className="max-md:size-11" disabled={i === 0 || busy} aria-label={e("up", { n: i + 1 })} onClick={() => move(i, -1)}><ArrowUp aria-hidden className="size-4" /></Button>
              <Button type="button" variant="ghost" size="icon" className="max-md:size-11" disabled={i === levels.length - 1 || busy} aria-label={e("down", { n: i + 1 })} onClick={() => move(i, 1)}><ArrowDown aria-hidden className="size-4" /></Button>
              <Button type="button" variant="ghost" size="icon" className="max-md:size-11" disabled={levels.length === 1 || busy} aria-label={e("remove", { n: i + 1 })}
                onClick={() => { setTypedMask(null); setLevels(levels.filter((_, k) => k !== i)); }}><Trash2 aria-hidden className="size-4" /></Button></div>}
          </fieldset></li>)}</ul>
          {!locked && <Button type="button" variant="outline" size="sm" className="max-md:h-11" disabled={levels.length >= 10 || busy}
            onClick={() => { setTypedMask(null); setLevels([...levels, newLevel("")]); }}><Plus aria-hidden className="mr-1 size-4" />{e("add_level")}</Button>}
          <div className="space-y-1"><Label htmlFor="structure-mask">{t("structures.fields.mask")}</Label>
            <Input id="structure-mask" value={mask} maxLength={40} disabled={locked || busy} className="font-mono max-md:h-11" onChange={(ev) => typeMask(ev.target.value)} />
            <p className="text-xs text-muted-foreground">{t("structures.maskHint")}</p></div>
        </section>

        {place && <section className="space-y-3"><h3 className="text-sm font-medium">{e("rules")}</h3>
          <div className="space-y-1"><Label htmlFor="structure-rule">{e("place_rule")}</Label>
            <select id="structure-rule" className={select} value={rule} disabled={busy} onChange={(ev) => setRule(ev.target.value as MachinePlaceRule)}>
              {(["warn", "block", "off"] as const).map((r) => <option key={r} value={r}>{e(`place_rules.${r}`)}</option>)}</select>
            <p className="text-xs text-muted-foreground">{e(input.level_roles ? "place_help" : "place_no_role")}</p></div>
          <label className="flex items-center gap-2 text-sm max-md:min-h-11"><Checkbox checked={single} disabled={busy} onCheckedChange={(v) => setSingle(v === true)} />{e("single")}</label>
          <fieldset className="space-y-2"><legend className="text-sm font-medium">{e("machine_types")}</legend>
            <p className="text-xs text-muted-foreground">{e("machine_help")}</p>
            <ul className="grid gap-2 lg:grid-cols-2">{machines.map((m, i) => <li key={i} className="flex items-center gap-2">
              <Input aria-label={e("machine_code", { n: i + 1 })} value={m.code} maxLength={6} disabled={busy} className="w-20 shrink-0 font-mono max-md:h-11"
                onChange={(ev) => setMachines(machines.map((x, k) => k === i ? { ...x, code: ev.target.value.toUpperCase() } : x))} />
              <Input aria-label={e("machine_label", { n: i + 1 })} value={m.label} maxLength={120} disabled={busy} className="max-md:h-11"
                onChange={(ev) => setMachines(machines.map((x, k) => k === i ? { ...x, label: ev.target.value } : x))} />
              <Button type="button" variant="ghost" size="icon" className="shrink-0 max-md:size-11" disabled={busy} aria-label={e("machine_remove", { code: m.code || i + 1 })} onClick={() => setMachines(machines.filter((_, k) => k !== i))}><Trash2 aria-hidden className="size-4" /></Button></li>)}</ul>
            <Button type="button" variant="outline" size="sm" className="max-md:h-11" disabled={busy || machines.length >= 100} onClick={() => setMachines([...machines, { code: "", label: "" }])}><Plus aria-hidden className="mr-1 size-4" />{e("machine_add")}</Button></fieldset>
        </section>}

        <div className="flex flex-wrap gap-x-6 gap-y-2">
          <label className="flex items-center gap-2 text-sm max-md:min-h-11"><Checkbox checked={isDefault} disabled={busy} onCheckedChange={(v) => setIsDefault(v === true)} />{t("structures.fields.default")}</label>
          <label className="flex items-center gap-2 text-sm max-md:min-h-11"><Checkbox checked={active} disabled={busy} onCheckedChange={(v) => setActive(v === true)} />{t("structures.fields.active")}</label>
        </div>
      </div>
      <DialogFooter className="items-center">
        {issue && <p role="alert" className="mr-auto text-xs text-destructive max-sm:basis-full">{t(`structures.issues.${issue}`)}</p>}
        <Button variant="outline" onClick={onClose}>{t("structures.cancel")}</Button>
        <Button disabled={Boolean(issue) || busy} onClick={() => save.mutate(input, { onSuccess: onClose })}>{t("numbering.save")}</Button>
      </DialogFooter>
    </SidePanelContent>
  </Dialog>;
}
