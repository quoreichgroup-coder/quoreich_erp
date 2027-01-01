import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useMyAccess } from "@/hooks/use-my-access";
import { CodeStructureEditor } from "@/components/CodeStructureEditor";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useCodeStructures } from "@/hooks/use-code-structures";
import { levelsSummary, type CodeStructure } from "@/lib/code-structures";

/*
 * Paramètres → Numérotation des pièces → Structures de codification (V341, indicateur de structure SAP) : masque
 * N / A / X et niveaux des postes techniques ; masque et niveaux figés dès le premier usage. Saisie : CodeStructureEditor.
 */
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
          <Table aria-label={t("structures.title")} mobileColumns={[{ label: t("structures.fields.kind") }, { label: t("structures.fields.code"), kind: "primary" }, { label: t("structures.fields.label"), wide: true },
            { label: t("structures.fields.mask"), wide: true }, { label: t("structures.fields.names"), wide: true }, { label: t("structures.status") }, { label: t("structures.edit"), kind: "actions" }]}>
            <TableHeader><TableRow>{["kind", "code", "label", "mask", "names"].map((f) => <TableHead key={f}>{t(`structures.fields.${f}`)}</TableHead>)}
              <TableHead>{t("structures.status")}</TableHead><TableHead><span className="sr-only">{t("structures.edit")}</span></TableHead></TableRow></TableHeader>
            <TableBody>{structures.data?.map((s) => <TableRow key={s.id} data-testid="code-structure-row">
              <TableCell>{t(`structures.kinds.${s.object_kind}`)}</TableCell><TableCell className="font-mono">{s.code}</TableCell><TableCell>{s.label}</TableCell>
              <TableCell className="break-all font-mono">{s.edit_mask}</TableCell><TableCell>{levelsSummary(s)}</TableCell>
              <TableCell className="text-xs">{[s.is_default && t("structures.default"), !s.active && t("structures.inactive"), s.used && t("structures.used")].filter(Boolean).join(" · ") || "—"}</TableCell>
              <TableCell className="text-right">{canEdit && <Button size="sm" variant="outline" onClick={() => setEditing(s)}>{t("structures.edit")}</Button>}</TableCell>
            </TableRow>)}</TableBody>
          </Table>
        )}
      </CardContent>
      {editing && <CodeStructureEditor structure={editing === "new" ? undefined : editing} all={structures.data ?? []} onClose={() => setEditing(null)} />}
    </Card>
  );
}
