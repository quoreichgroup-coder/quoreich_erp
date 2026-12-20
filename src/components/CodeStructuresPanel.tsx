import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useMyAccess } from "@/hooks/use-my-access";
import { useCodeStructures, useSaveCodeStructure, type StructureInput } from "@/hooks/use-code-structures";
import { levelsSummary, maskExample, structureIssue, suggestLevelEnds, type CodeStructure } from "@/lib/code-structures";

/*
 * Paramètres → Numérotation des pièces → Structures de codification (V341, indicateur de structure SAP) : masque
 * N / A / X et niveaux des postes techniques ; masque et niveaux figés dès le premier usage.
 */
type Draft = { id?: string; object_kind: CodeStructure["object_kind"]; code: string; label: string; edit_mask: string; ends: string; names: string; is_default: boolean; active: boolean };

const toDraft = (s?: CodeStructure): Draft => s
  ? { id: s.id, object_kind: s.object_kind, code: s.code, label: s.label, edit_mask: s.edit_mask, ends: s.level_ends.join(", "), names: s.level_names.join(", "),
      is_default: s.is_default, active: s.active }
  : { object_kind: "functional_location", code: "", label: "", edit_mask: "", ends: "", names: "", is_default: false, active: true };

const parseEnds = (v: string) => v.split(/[,;\s]+/).filter(Boolean).map(Number);
const parseNames = (v: string) => v.split(",").map((n) => n.trim());

function StructureDialog({ structure, onClose }: { structure?: CodeStructure; onClose: () => void }) {
  const { t } = useTranslation("settings");
  const save = useSaveCodeStructure();
  const [d, setD] = useState<Draft>(toDraft(structure));
  const locked = Boolean(structure?.used);
  const input: StructureInput = {
    id: d.id, object_kind: d.object_kind, code: d.code, label: d.label, edit_mask: d.edit_mask,
    level_ends: parseEnds(d.ends), level_names: parseNames(d.names), is_default: d.is_default, active: d.active,
  };
  const issue = structureIssue(input) ?? (d.label.trim() ? null : "label");
  const field = (id: keyof Draft, label: string, extra: { disabled?: boolean; hint?: string } = {}) => (
    <div className="space-y-1">
      <Label htmlFor={`structure-${id}`}>{label}</Label>
      <Input id={`structure-${id}`} value={String(d[id] ?? "")} disabled={extra.disabled || save.isPending}
        onChange={(e) => setD({ ...d, [id]: e.target.value })} className={id === "edit_mask" || id === "code" ? "font-mono" : undefined} />
      {extra.hint && <p className="text-xs text-muted-foreground">{extra.hint}</p>}
    </div>
  );
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-w-lg">
        <DialogHeader><DialogTitle>{structure ? t("structures.editTitle", { code: structure.code }) : t("structures.newTitle")}</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1">
            <Label htmlFor="structure-kind">{t("structures.fields.kind")}</Label>
            <select id="structure-kind" className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
              value={d.object_kind} disabled={Boolean(structure) || save.isPending}
              onChange={(e) => setD({ ...d, object_kind: e.target.value as CodeStructure["object_kind"] })}>
              <option value="functional_location">{t("structures.kinds.functional_location")}</option>
              <option value="warehouse_bin">{t("structures.kinds.warehouse_bin")}</option>
            </select>
          </div>
          {field("code", t("structures.fields.code"), { disabled: Boolean(structure) })}
          {field("label", t("structures.fields.label"))}
          {field("edit_mask", t("structures.fields.mask"), { disabled: locked, hint: t("structures.maskHint") })}
          <div className="flex items-end gap-2">
            <div className="flex-1">{field("ends", t("structures.fields.ends"), { disabled: locked, hint: t("structures.endsHint") })}</div>
            {!locked && <Button type="button" variant="outline" size="sm" className="mb-5"
              onClick={() => setD({ ...d, ends: suggestLevelEnds(d.edit_mask).join(", ") })}>{t("structures.suggest")}</Button>}
          </div>
          {field("names", t("structures.fields.names"), { hint: t("structures.namesHint") })}
          {d.edit_mask && <p className="text-xs text-muted-foreground">{t("structures.example", { example: maskExample(d.edit_mask) })}</p>}
          {locked && <p className="text-xs text-muted-foreground">{t("structures.locked")}</p>}
          <div className="flex gap-6">
            <label className="flex items-center gap-2 text-sm"><Checkbox checked={d.is_default} disabled={save.isPending}
              onCheckedChange={(v) => setD({ ...d, is_default: v === true })} />{t("structures.fields.default")}</label>
            <label className="flex items-center gap-2 text-sm"><Checkbox checked={d.active} disabled={save.isPending}
              onCheckedChange={(v) => setD({ ...d, active: v === true })} />{t("structures.fields.active")}</label>
          </div>
          {issue && <p role="alert" className="text-xs text-destructive">{t(`structures.issues.${issue}`)}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{t("structures.cancel")}</Button>
          <Button disabled={Boolean(issue) || save.isPending}
            onClick={() => save.mutate(input, { onSuccess: onClose })}>{t("numbering.save")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function CodeStructuresPanel() {
  const { t } = useTranslation("settings");
  const structures = useCodeStructures();
  const access = useMyAccess();
  const canEdit = access.data?.permissions.includes("numbering.settings") ?? false;
  const [editing, setEditing] = useState<CodeStructure | "new" | null>(null);
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
        <CardTitle className="text-sm">{t("structures.title")}</CardTitle>
        {canEdit && <Button size="sm" onClick={() => setEditing("new")}>{t("structures.add")}</Button>}
      </CardHeader>
      <CardContent className="space-y-2">
        <p className="text-sm text-muted-foreground">{t("structures.intro")}</p>
        {structures.isPending && <p className="text-sm text-muted-foreground">{t("numbering.loading")}</p>}
        {structures.isError && <p role="alert" className="text-sm text-destructive">{structures.error.message}</p>}
        {structures.data?.length === 0 && <p className="text-sm text-muted-foreground">{t("structures.empty")}</p>}
        {(structures.data?.length ?? 0) > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted-foreground">
                <tr><th className="px-3 py-2">{t("structures.fields.kind")}</th><th className="px-3 py-2">{t("structures.fields.code")}</th><th className="px-3 py-2">{t("structures.fields.label")}</th>
                  <th className="px-3 py-2">{t("structures.fields.mask")}</th><th className="px-3 py-2">{t("structures.fields.names")}</th>
                  <th className="px-3 py-2">{t("structures.status")}</th><th className="px-3 py-2" /></tr>
              </thead>
              <tbody>
                {structures.data?.map((s) => (
                  <tr key={s.id} className="border-t border-border/60" data-testid="code-structure-row">
                    <td className="px-3 py-2">{t(`structures.kinds.${s.object_kind}`)}</td>
                    <td className="px-3 py-2 font-mono">{s.code}</td>
                    <td className="px-3 py-2">{s.label}</td>
                    <td className="px-3 py-2 font-mono">{s.edit_mask}</td>
                    <td className="px-3 py-2">{levelsSummary(s)}</td>
                    <td className="px-3 py-2 text-xs">
                      {[s.is_default && t("structures.default"), !s.active && t("structures.inactive"), s.used && t("structures.used")]
                        .filter(Boolean).join(" · ") || "—"}
                    </td>
                    <td className="px-3 py-2 text-right">
                      {canEdit && <Button size="sm" variant="outline" onClick={() => setEditing(s)}>{t("structures.edit")}</Button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
      {editing && <StructureDialog structure={editing === "new" ? undefined : editing} onClose={() => setEditing(null)} />}
    </Card>
  );
}
