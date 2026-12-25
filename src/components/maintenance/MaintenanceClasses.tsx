import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHeader, TableRow } from "@/components/ui/table";
import { FieldSelect, LoadError } from "@/components/maintenance/MaintenanceCommon";
import { FormDialog, TextField } from "@/components/maintenance/MaintenanceForms";
import { useMaintenanceRead, useMaintenanceRun } from "@/hooks/use-maintenance";
import {
  CHARACTERISTIC_TYPE_LABEL, characteristicInput, characteristicText,
  type CharacteristicType, type MaintenanceCharacteristic, type MaintenanceClass, type MaintenanceEngineering, type MaintenanceSetup,
} from "@/lib/maintenance";

import { tr } from "@/i18n";
import { GridNoMatch, GridStatus, useGrid } from "@/components/maintenance/common/grid";
import { usePaged } from "@/components/maintenance/common/lists";
/**
 * Classes et caractéristiques (V266) : une caractéristique a un code et un type figés ; une classe regroupe des
 * caractéristiques, certaines obligatoires, avec une valeur par défaut. Un équipement classé porte leurs valeurs.
 */
export function ClassesTab({ tenantId, setup }: { tenantId: string; setup: MaintenanceSetup }) {
  const engineering = useMaintenanceRead<MaintenanceEngineering>(tenantId, "read_engineering");
  const { run, busy } = useMaintenanceRun(tenantId);
  const [char, setChar] = useState<MaintenanceCharacteristic | "new" | null>(null);
  const [cls, setCls] = useState<MaintenanceClass | "new" | null>(null);
  const canEdit = setup.permissions["maintenance.engineering"] === true || setup.permissions["maintenance.master_data"] === true;
  const characteristics = engineering.data?.characteristics ?? [];
  const classes = engineering.data?.classes ?? [];
  const label = (id: string) => characteristics.find((c) => c.id === id)?.label ?? "?";
  const gridCharacteristics = useGrid<MaintenanceCharacteristic>("characteristics", [
    { key: "code", label: tr("maintenance:classes.code_2"), kind: "primary", text: (c) => c.code, cellClassName: "font-mono text-xs", cell: (c) => <>{c.code}</> },
    { key: "label", label: tr("maintenance:classes.libelle_2"), text: (c) => c.label, cell: (c) => <>{c.label}{c.unit && <span className="text-muted-foreground"> ({c.unit})</span>}
        {!c.active && <Badge variant="outline" className="ml-1">{tr("maintenance:classes.inactive")}</Badge>}</> },
    { key: "type", label: tr("maintenance:classes.type"), filter: "values", text: (c) => CHARACTERISTIC_TYPE_LABEL[c.data_type], cell: (c) => <>{CHARACTERISTIC_TYPE_LABEL[c.data_type]}{c.choices && <div className="text-xs text-muted-foreground">{c.choices.join(", ")}</div>}</> },
    { key: "actions", label: tr("maintenance:classes.actions"), kind: "actions", pin: "end", headClassName: "md:text-right", cellClassName: "md:text-right", cell: (c) => <><Button size="sm" variant="outline" disabled={!canEdit} onClick={() => setChar(c)}>{tr("maintenance:classes.modifier")}</Button></> },
  ], characteristics);
  const pagedCharacteristics = usePaged(gridCharacteristics.rows);
  const gridClasses = useGrid<MaintenanceClass>("equipment-classes", [
    { key: "code", label: tr("maintenance:classes.code_2"), kind: "primary", text: (c) => c.code, cellClassName: "font-mono text-xs", cell: (c) => <>{c.code}</> },
    { key: "name", label: tr("maintenance:classes.nom_2"), text: (c) => c.name, cell: (c) => <>{c.name}{!c.active && <Badge variant="outline" className="ml-1">{tr("maintenance:classes.inactive")}</Badge>}</> },
    { key: "characteristics", label: tr("maintenance:classes.caracteristiques"), text: (c) => c.characteristics.map((x) => label(x.characteristic_id)).join(", "), cellClassName: "text-xs", cell: (c) => <>{c.characteristics.map((x) => `${label(x.characteristic_id)}${x.required ? " *" : ""}`).join(", ") || "—"}</> },
    { key: "actions", label: tr("maintenance:classes.actions"), kind: "actions", pin: "end", headClassName: "md:text-right", cellClassName: "md:text-right", cell: (c) => <><Button size="sm" variant="outline" disabled={!canEdit} onClick={() => setCls(c)}>{tr("maintenance:classes.modifier")}</Button></> },
  ], classes);
  const pagedClasses = usePaged(gridClasses.rows);
  return <div className="grid gap-4 lg:grid-cols-2">
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <CardTitle>{tr("maintenance:classes.caracteristiques")}</CardTitle>
        <Button disabled={!canEdit} onClick={() => setChar("new")}>{tr("maintenance:classes.nouvelle_caracteristique")}</Button>
      </CardHeader>
      <CardContent className="overflow-x-auto">
        <LoadError query={engineering} />
        <GridStatus grid={gridCharacteristics} />
        {pagedCharacteristics.search}
        <Table aria-label={tr("maintenance:classes.caracteristiques")} mobileColumns={gridCharacteristics.mobileColumns}>
          <TableHeader><TableRow>{gridCharacteristics.heads()}</TableRow></TableHeader>
          <TableBody>
            {pagedCharacteristics.rows.map((c) => <TableRow key={c.id}>{gridCharacteristics.cells(c)}</TableRow>)}
            <GridNoMatch grid={gridCharacteristics} />
            {!engineering.isPending && characteristics.length === 0 && <TableRow><TableCell colSpan={gridCharacteristics.span} className="text-center text-muted-foreground">
              {tr("maintenance:classes.aucune_caracteristique")}</TableCell></TableRow>}
          </TableBody>
        </Table>
        {pagedCharacteristics.bar}
      </CardContent>
    </Card>
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <CardTitle>{tr("maintenance:classes.classes_d_equipement")}</CardTitle>
        <Button disabled={!canEdit} onClick={() => setCls("new")}>{tr("maintenance:classes.nouvelle_classe")}</Button>
      </CardHeader>
      <CardContent className="overflow-x-auto">
        <GridStatus grid={gridClasses} />
        {pagedClasses.search}
        <Table aria-label={tr("maintenance:classes.classes_d_equipement")} mobileColumns={gridClasses.mobileColumns}>
          <TableHeader><TableRow>{gridClasses.heads()}</TableRow></TableHeader>
          <TableBody>
            {pagedClasses.rows.map((c) => <TableRow key={c.id}>{gridClasses.cells(c)}</TableRow>)}
            <GridNoMatch grid={gridClasses} />
            {!engineering.isPending && classes.length === 0 && <TableRow><TableCell colSpan={gridClasses.span} className="text-center text-muted-foreground">
              {tr("maintenance:classes.aucune_classe")}</TableCell></TableRow>}
          </TableBody>
        </Table>
        {pagedClasses.bar}
      </CardContent>
    </Card>
    {char && <CharacteristicDialog item={char === "new" ? null : char} busy={busy} onClose={() => setChar(null)}
      onSubmit={async (d) => { if (await run("save_characteristic", d, tr("maintenance:messages.caracteristique_enregistree"))) setChar(null); }} />}
    {cls && <ClassDialog item={cls === "new" ? null : cls} characteristics={characteristics.filter((c) => c.active)} busy={busy}
      onClose={() => setCls(null)}
      onSubmit={async (d) => { if (await run("save_class", d, tr("maintenance:messages.classe_enregistree"))) setCls(null); }} />}
  </div>;
}

function CharacteristicDialog({ item, busy, onClose, onSubmit }: {
  item: MaintenanceCharacteristic | null; busy: boolean; onClose: () => void; onSubmit: (d: Record<string, unknown>) => void;
}) {
  const [code, setCode] = useState(item?.code ?? "");
  const [label, setLabel] = useState(item?.label ?? "");
  const [type, setType] = useState<CharacteristicType>(item?.data_type ?? "text");
  const [unit, setUnit] = useState(item?.unit ?? "");
  const [choices, setChoices] = useState((item?.choices ?? []).join("; "));
  const [active, setActive] = useState(item?.active ?? true);
  const list = choices.split(";").map((x) => x.trim()).filter(Boolean);
  const valid = code.trim() && label.trim() && (type !== "choice" || list.length > 0);
  return <FormDialog title={item ? tr("maintenance:tpl.characteristic_code", { code: item.code }) : tr("maintenance:classes.nouvelle_caracteristique")} busy={busy} canSubmit={Boolean(valid)}
    onClose={onClose} onSubmit={() => onSubmit({
      ...(item ? { id: item.id, expected_version: item.version } : { code, data_type: type }),
      label, unit: unit.trim() || null, active, ...(type === "choice" ? { choices: list } : {}),
    })}>
    <TextField id="eam-char-code" label={tr("maintenance:classes.code")} value={code} onChange={setCode} disabled={Boolean(item)} />
    <TextField id="eam-char-label" label={tr("maintenance:classes.libelle")} value={label} onChange={setLabel} />
    <FieldSelect id="eam-char-type" label={tr("maintenance:classes.type")} value={type} onChange={(v) => setType(v as CharacteristicType)} disabled={Boolean(item)}
      options={Object.entries(CHARACTERISTIC_TYPE_LABEL).map(([value, l]) => ({ value, label: l }))} />
    {type === "number" && <TextField id="eam-char-unit" label={tr("maintenance:classes.unite")} value={unit} onChange={setUnit} />}
    {type === "choice" && <TextField id="eam-char-choices" label={tr("maintenance:classes.valeurs_separees_par")} value={choices} onChange={setChoices} />}
    <div className="flex items-center gap-2"><Switch id="eam-char-active" checked={active} onCheckedChange={setActive} />
      <Label htmlFor="eam-char-active">{tr("maintenance:classes.active")}</Label></div>
  </FormDialog>;
}

function ClassDialog({ item, characteristics, busy, onClose, onSubmit }: {
  item: MaintenanceClass | null; characteristics: MaintenanceCharacteristic[]; busy: boolean; onClose: () => void;
  onSubmit: (d: Record<string, unknown>) => void;
}) {
  const [code, setCode] = useState(item?.code ?? "");
  const [name, setName] = useState(item?.name ?? "");
  const [active, setActive] = useState(item?.active ?? true);
  const [rows, setRows] = useState(item?.characteristics.map((c) => ({ id: c.characteristic_id, required: c.required,
    def: characteristicText(c.default_value) })) ?? []);
  const free = characteristics.filter((c) => !rows.some((r) => r.id === c.id));
  return <FormDialog title={item ? tr("maintenance:tpl.class_code", { code: item.code }) : tr("maintenance:classes.nouvelle_classe")} busy={busy}
    canSubmit={Boolean(code.trim() && name.trim() && rows.every((r) => r.id))} onClose={onClose}
    onSubmit={() => onSubmit({
      ...(item ? { id: item.id, expected_version: item.version } : { code }), name, active,
      characteristics: rows.map((r) => ({ characteristic_id: r.id, required: r.required, default_value: characteristicInput(r.def) })),
    })}>
    <TextField id="eam-class-code" label={tr("maintenance:classes.code")} value={code} onChange={setCode} disabled={Boolean(item)} />
    <TextField id="eam-class-name" label={tr("maintenance:classes.nom")} value={name} onChange={setName} />
    <div className="flex items-center gap-2"><Switch id="eam-class-active" checked={active} onCheckedChange={setActive} />
      <Label htmlFor="eam-class-active">{tr("maintenance:classes.active")}</Label></div>
    <h3 className="text-sm font-semibold">{tr("maintenance:classes.caracteristiques_de_la_classe")}</h3>
    {rows.map((r, i) => <div key={i} className="grid gap-2 sm:grid-cols-[1fr_8rem_auto] sm:items-end">
      <FieldSelect id={`eam-class-char-${i}`} label={tr("maintenance:tpl.characteristic_n", { n: i + 1 })} value={r.id} placeholder={tr("maintenance:classes.choisir")}
        onChange={(v) => setRows(rows.map((x, j) => (j === i ? { ...x, id: v } : x)))}
        options={characteristics.filter((c) => c.id === r.id || !rows.some((x) => x.id === c.id))
          .map((c) => ({ value: c.id, label: `${c.code} — ${c.label}` }))} />
      <TextField id={`eam-class-def-${i}`} label={tr("maintenance:classes.par_defaut")} value={r.def}
        onChange={(v) => setRows(rows.map((x, j) => (j === i ? { ...x, def: v } : x)))} />
      <Button size="sm" variant="ghost" onClick={() => setRows(rows.filter((_, j) => j !== i))}>{tr("maintenance:classes.retirer")}</Button>
      <div className="flex items-center gap-2 sm:col-span-3"><Switch id={`eam-class-req-${i}`} checked={r.required}
        onCheckedChange={(v) => setRows(rows.map((x, j) => (j === i ? { ...x, required: v } : x)))} />
        <Label htmlFor={`eam-class-req-${i}`}>{tr("maintenance:classes.obligatoire")}</Label></div>
    </div>)}
    <Button size="sm" variant="outline" disabled={free.length === 0}
      onClick={() => setRows([...rows, { id: "", required: false, def: "" }])}>{tr("maintenance:classes.ajouter_une_caracteristique")}</Button>
  </FormDialog>;
}

/**
 * Champs de classe dans « Décrire » : classe et valeurs de ses caractéristiques (envoyées par code). Un champ
 * obligatoire vide est refusé par la base, qui applique aussi la valeur par défaut de la classe.
 */
export function ObjectClassFields({ engineering, classId, onClassChange, values, onValuesChange }: {
  engineering: MaintenanceEngineering | undefined; classId: string; onClassChange: (id: string) => void;
  values: Record<string, string>; onValuesChange: (v: Record<string, string>) => void;
}) {
  const classes = (engineering?.classes ?? []).filter((c) => c.active || c.id === classId);
  const chosen = classes.find((c) => c.id === classId);
  const byId = new Map((engineering?.characteristics ?? []).map((c) => [c.id, c]));
  return <>
    <FieldSelect id="eam-object-class" label={tr("maintenance:classes.classe")} value={classId} onChange={onClassChange} placeholder="—"
      options={classes.map((c) => ({ value: c.id, label: `${c.code} — ${c.name}` }))} />
    {chosen?.characteristics.map((x) => {
      const c = byId.get(x.characteristic_id);
      if (!c) return null;
      const id = `eam-object-char-${c.code}`;
      const text = `${c.label}${c.unit ? ` (${c.unit})` : ""}${x.required ? " *" : ""}`;
      const set = (v: string) => onValuesChange({ ...values, [c.code]: v });
      if (c.data_type === "choice" || c.data_type === "boolean") {
        return <FieldSelect key={c.id} id={id} label={text} value={values[c.code] ?? ""} onChange={set} placeholder="—"
          options={(c.data_type === "boolean" ? ["oui", "non"] : c.choices ?? []).map((v) => ({ value: v, label: v }))} />;
      }
      return <TextField key={c.id} id={id} label={text} value={values[c.code] ?? ""} onChange={set} type={c.data_type === "date" ? "date" : "text"} />;
    })}
  </>;
}
