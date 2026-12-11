import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { FieldSelect } from "@/components/maintenance/MaintenanceCommon";
import { FormDialog, TextField } from "@/components/maintenance/MaintenanceForms";
import { useMaintenanceRead, useMaintenanceRun } from "@/hooks/use-maintenance";
import {
  CHARACTERISTIC_TYPE_LABEL, characteristicInput, characteristicText,
  type CharacteristicType, type MaintenanceCharacteristic, type MaintenanceClass, type MaintenanceEngineering, type MaintenanceSetup,
} from "@/lib/maintenance";

/**
 * Classes et caractéristiques (V251) : une caractéristique a un code et un type figés ; une classe regroupe des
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
  return <div className="grid gap-4 lg:grid-cols-2">
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <CardTitle>Caractéristiques</CardTitle>
        <Button disabled={!canEdit} onClick={() => setChar("new")}>Nouvelle caractéristique</Button>
      </CardHeader>
      <CardContent className="overflow-x-auto">
        {engineering.error && <p role="alert" className="text-sm text-destructive">{engineering.error.message}</p>}
        <Table aria-label="Caractéristiques">
          <TableHeader><TableRow><TableHead>Code</TableHead><TableHead>Libellé</TableHead><TableHead>Type</TableHead>
            <TableHead className="text-right">Actions</TableHead></TableRow></TableHeader>
          <TableBody>
            {characteristics.map((c) => <TableRow key={c.id}>
              <TableCell className="font-mono text-xs">{c.code}</TableCell>
              <TableCell>{c.label}{c.unit && <span className="text-muted-foreground"> ({c.unit})</span>}
                {!c.active && <Badge variant="outline" className="ml-1">Inactive</Badge>}</TableCell>
              <TableCell>{CHARACTERISTIC_TYPE_LABEL[c.data_type]}{c.choices && <div className="text-xs text-muted-foreground">{c.choices.join(", ")}</div>}</TableCell>
              <TableCell className="text-right"><Button size="sm" variant="outline" disabled={!canEdit} onClick={() => setChar(c)}>Modifier</Button></TableCell>
            </TableRow>)}
            {!engineering.isPending && characteristics.length === 0 && <TableRow><TableCell colSpan={4} className="text-center text-muted-foreground">
              Aucune caractéristique.</TableCell></TableRow>}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <CardTitle>Classes d'équipement</CardTitle>
        <Button disabled={!canEdit} onClick={() => setCls("new")}>Nouvelle classe</Button>
      </CardHeader>
      <CardContent className="overflow-x-auto">
        <Table aria-label="Classes d'équipement">
          <TableHeader><TableRow><TableHead>Code</TableHead><TableHead>Nom</TableHead><TableHead>Caractéristiques</TableHead>
            <TableHead className="text-right">Actions</TableHead></TableRow></TableHeader>
          <TableBody>
            {classes.map((c) => <TableRow key={c.id}>
              <TableCell className="font-mono text-xs">{c.code}</TableCell>
              <TableCell>{c.name}{!c.active && <Badge variant="outline" className="ml-1">Inactive</Badge>}</TableCell>
              <TableCell className="text-xs">{c.characteristics.map((x) => `${label(x.characteristic_id)}${x.required ? " *" : ""}`).join(", ") || "—"}</TableCell>
              <TableCell className="text-right"><Button size="sm" variant="outline" disabled={!canEdit} onClick={() => setCls(c)}>Modifier</Button></TableCell>
            </TableRow>)}
            {!engineering.isPending && classes.length === 0 && <TableRow><TableCell colSpan={4} className="text-center text-muted-foreground">
              Aucune classe.</TableCell></TableRow>}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
    {char && <CharacteristicDialog item={char === "new" ? null : char} busy={busy} onClose={() => setChar(null)}
      onSubmit={async (d) => { if (await run("save_characteristic", d, "Caractéristique enregistrée")) setChar(null); }} />}
    {cls && <ClassDialog item={cls === "new" ? null : cls} characteristics={characteristics.filter((c) => c.active)} busy={busy}
      onClose={() => setCls(null)}
      onSubmit={async (d) => { if (await run("save_class", d, "Classe enregistrée")) setCls(null); }} />}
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
  return <FormDialog title={item ? `Caractéristique ${item.code}` : "Nouvelle caractéristique"} busy={busy} canSubmit={Boolean(valid)}
    onClose={onClose} onSubmit={() => onSubmit({
      ...(item ? { id: item.id, expected_version: item.version } : { code, data_type: type }),
      label, unit: unit.trim() || null, active, ...(type === "choice" ? { choices: list } : {}),
    })}>
    <TextField id="eam-char-code" label="Code *" value={code} onChange={setCode} disabled={Boolean(item)} />
    <TextField id="eam-char-label" label="Libellé *" value={label} onChange={setLabel} />
    <FieldSelect id="eam-char-type" label="Type" value={type} onChange={(v) => setType(v as CharacteristicType)} disabled={Boolean(item)}
      options={Object.entries(CHARACTERISTIC_TYPE_LABEL).map(([value, l]) => ({ value, label: l }))} />
    {type === "number" && <TextField id="eam-char-unit" label="Unité" value={unit} onChange={setUnit} />}
    {type === "choice" && <TextField id="eam-char-choices" label="Valeurs (séparées par ;) *" value={choices} onChange={setChoices} />}
    <div className="flex items-center gap-2"><Switch id="eam-char-active" checked={active} onCheckedChange={setActive} />
      <Label htmlFor="eam-char-active">Active</Label></div>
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
  return <FormDialog title={item ? `Classe ${item.code}` : "Nouvelle classe"} busy={busy}
    canSubmit={Boolean(code.trim() && name.trim() && rows.every((r) => r.id))} onClose={onClose}
    onSubmit={() => onSubmit({
      ...(item ? { id: item.id, expected_version: item.version } : { code }), name, active,
      characteristics: rows.map((r) => ({ characteristic_id: r.id, required: r.required, default_value: characteristicInput(r.def) })),
    })}>
    <TextField id="eam-class-code" label="Code *" value={code} onChange={setCode} disabled={Boolean(item)} />
    <TextField id="eam-class-name" label="Nom *" value={name} onChange={setName} />
    <div className="flex items-center gap-2"><Switch id="eam-class-active" checked={active} onCheckedChange={setActive} />
      <Label htmlFor="eam-class-active">Active</Label></div>
    <h3 className="text-sm font-semibold">Caractéristiques de la classe</h3>
    {rows.map((r, i) => <div key={i} className="grid gap-2 sm:grid-cols-[1fr_8rem_auto] sm:items-end">
      <FieldSelect id={`eam-class-char-${i}`} label={`Caractéristique ${i + 1}`} value={r.id} placeholder="— Choisir —"
        onChange={(v) => setRows(rows.map((x, j) => (j === i ? { ...x, id: v } : x)))}
        options={characteristics.filter((c) => c.id === r.id || !rows.some((x) => x.id === c.id))
          .map((c) => ({ value: c.id, label: `${c.code} — ${c.label}` }))} />
      <TextField id={`eam-class-def-${i}`} label="Par défaut" value={r.def}
        onChange={(v) => setRows(rows.map((x, j) => (j === i ? { ...x, def: v } : x)))} />
      <Button size="sm" variant="ghost" onClick={() => setRows(rows.filter((_, j) => j !== i))}>Retirer</Button>
      <div className="flex items-center gap-2 sm:col-span-3"><Switch id={`eam-class-req-${i}`} checked={r.required}
        onCheckedChange={(v) => setRows(rows.map((x, j) => (j === i ? { ...x, required: v } : x)))} />
        <Label htmlFor={`eam-class-req-${i}`}>Obligatoire</Label></div>
    </div>)}
    <Button size="sm" variant="outline" disabled={free.length === 0}
      onClick={() => setRows([...rows, { id: "", required: false, def: "" }])}>Ajouter une caractéristique</Button>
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
    <FieldSelect id="eam-object-class" label="Classe" value={classId} onChange={onClassChange} placeholder="—"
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
