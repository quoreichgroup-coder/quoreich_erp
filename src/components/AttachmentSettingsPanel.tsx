import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";
import { Table } from "@/components/ui/table";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useMyAccess } from "@/hooks/use-my-access";
import { useAttachmentCategories, useAttachmentSettings, useSaveAttachmentCategory, useSaveAttachmentSettings } from "@/hooks/use-attachments";
import { DOC_TYPE_LABELS, REQUIRABLE, type AttachmentDocType } from "@/lib/attachments";

/*
 * Paramètres des pièces jointes (V138) : taille, types admis, archivage après validation, catégorie obligatoire ;
 * catégories (pièces concernées, pièce jointe exigée avant soumission). Écriture : droit documents.settings.
 */
const TYPES: [string, string][] = lazyValue(() => [
  ["application/pdf", "PDF"], ["image/jpeg", "JPEG"], ["image/png", "PNG"], ["image/webp", "WebP"], ["image/heic", tr("platform:attachments.type_heic")],
  ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Excel (.xlsx)"],
  ["application/vnd.openxmlformats-officedocument.wordprocessingml.document", "Word (.docx)"], ["text/csv", "CSV"], ["application/xml", "XML"], ["text/xml", tr("platform:attachments.type_xml_text")],
]);
const DEFAULT_TYPES = TYPES.map(([mime]) => mime);
const ALL_DOC_TYPES = Object.keys(DOC_TYPE_LABELS) as AttachmentDocType[];

export function AttachmentSettingsPanel() {
  const { t } = useTranslation("platform");
  const access = useMyAccess();
  const canEdit = access.data?.permissions.includes("documents.settings") ?? false;
  const settings = useAttachmentSettings();
  const cats = useAttachmentCategories();
  const saveSettings = useSaveAttachmentSettings();
  const saveCat = useSaveAttachmentCategory();
  const s = settings.data;
  const current = {
    max_size_mb: s ? Number(s.max_size_mb) : 10,
    allowed_mime_types: (s?.allowed_mime_types as string[] | undefined) ?? DEFAULT_TYPES,
    lock_after_validation: s ? Boolean(s.lock_after_validation) : true,
    require_category: s ? Boolean(s.require_category) : false,
  };
  const save = (patch: Partial<typeof current>) => saveSettings.mutate({ ...current, ...patch });
  const [code, setCode] = useState("");
  const [label, setLabel] = useState("");

  return (
    <div className="space-y-4 text-xs" data-testid="attachment-settings">
      <div className="bg-card border border-border rounded-lg p-4 space-y-3">
        <h3 className="text-sm font-semibold">{t("attachments.settings")}</h3>
        <div className="flex flex-wrap items-end gap-4">
          <div className="space-y-1"><Label className="text-xs" htmlFor="att-max">{t("attachments.max_size")}</Label>
            <Input id="att-max" type="number" min={1} max={50} className="h-8 text-xs w-24" defaultValue={current.max_size_mb} key={current.max_size_mb} disabled={!canEdit}
              onBlur={(e) => { const n = Number(e.target.value); if (n >= 1 && n <= 50 && n !== current.max_size_mb) save({ max_size_mb: n }); }} /></div>
          <label className="flex items-center gap-2"><input type="checkbox" checked={current.lock_after_validation} disabled={!canEdit}
            onChange={(e) => save({ lock_after_validation: e.target.checked })} />{t("attachments.lock_after_validation")}</label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={current.require_category} disabled={!canEdit}
            onChange={(e) => save({ require_category: e.target.checked })} />{t("attachments.category_required")}</label>
        </div>
        <fieldset className="space-y-1"><legend className="font-medium">{t("attachments.allowed_types")}</legend>
          <div className="flex flex-wrap gap-3">{TYPES.map(([mime, name]) => (
            <label key={mime} className="flex items-center gap-1"><input type="checkbox" checked={current.allowed_mime_types.includes(mime)} disabled={!canEdit}
              onChange={(e) => save({ allowed_mime_types: e.target.checked ? [...current.allowed_mime_types, mime] : current.allowed_mime_types.filter((x) => x !== mime) })} />{name}</label>))}
          </div></fieldset>
      </div>

      <div className="bg-card border border-border rounded-lg p-4 space-y-2">
        <h3 className="text-sm font-semibold">{t("attachments.categories")}</h3>
        <p className="text-muted-foreground">{t("attachments.categories_help")}</p>
        <Table aria-label={t("attachments.categories")} className="w-full">
          <thead className="text-muted-foreground"><tr><th className="text-left">{t("attachments.category")}</th><th className="text-left">{t("attachments.documents_concerned")}</th><th className="text-left">{t("attachments.required_before")}</th><th className="text-left">{t("attachments.active")}</th></tr></thead>
          <tbody>{(cats.data ?? []).map((c: any) => (
            <tr key={c.id} className="border-t border-border/50 align-top" data-testid="attachment-category-row">
              <td className="py-1 pr-2"><span className="font-medium">{c.label}</span> <span className="text-muted-foreground font-mono">{c.code}</span></td>
              <td className="pr-2">
                <select multiple aria-label={t("attachments.documents_concerned_by", { label: c.label })} className="h-20 w-56 rounded-md border border-input bg-background text-xs" disabled={!canEdit}
                  value={c.doc_types ?? []} onChange={(e) => { const v = Array.from(e.target.selectedOptions).map((o) => o.value); saveCat.mutate({ id: c.id, doc_types: v.length ? v : null }); }}>
                  {ALL_DOC_TYPES.map((type) => <option key={type} value={type}>{DOC_TYPE_LABELS[type]}</option>)}</select>
                <p className="text-muted-foreground">{c.doc_types ? "" : t("attachments.all_documents")}</p></td>
              <td className="pr-2">{REQUIRABLE.map((type) => (
                <label key={type} className="flex items-center gap-1"><input type="checkbox" checked={(c.required_for ?? []).includes(type)} disabled={!canEdit}
                  aria-label={t("attachments.required_for", { label: c.label, type: DOC_TYPE_LABELS[type] })}
                  onChange={(e) => saveCat.mutate({ id: c.id, required_for: e.target.checked ? [...(c.required_for ?? []), type] : (c.required_for ?? []).filter((x: string) => x !== type) })} />
                  {type === "import_file" ? t("attachments.import_file_clearance") : DOC_TYPE_LABELS[type]}</label>))}</td>
              <td><input type="checkbox" aria-label={t("attachments.category_active", { label: c.label })} checked={Boolean(c.is_active)} disabled={!canEdit} onChange={(e) => saveCat.mutate({ id: c.id, is_active: e.target.checked })} /></td>
            </tr>))}</tbody>
        </Table>
        {canEdit && (
          <div className="flex flex-wrap items-end gap-2 pt-2">
            <div className="space-y-1"><Label className="text-xs" htmlFor="att-cat-code">{t("attachments.code")}</Label>
              <Input id="att-cat-code" className="h-8 text-xs w-32 font-mono" value={code} onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, "_"))} /></div>
            <div className="space-y-1"><Label className="text-xs" htmlFor="att-cat-label">{t("attachments.label")}</Label>
              <Input id="att-cat-label" className="h-8 text-xs w-56" value={label} onChange={(e) => setLabel(e.target.value)} /></div>
            <Button size="sm" className="h-8 text-xs" disabled={!code || !label.trim() || saveCat.isPending}
              onClick={() => saveCat.mutate({ code, label: label.trim() }, { onSuccess: () => { setCode(""); setLabel(""); } })}>{t("attachments.add_category")}</Button>
          </div>
        )}
      </div>
    </div>
  );
}
