import { appPrompt } from "@/lib/app-dialogs";
import { Table } from "@/components/ui/table";
import { useRef, useState } from "react";
import { Paperclip } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useMyAccess } from "@/hooks/use-my-access";
import { openAttachment, useAttachmentCategories, useAttachments, useDeleteAttachment, useUploadAttachment } from "@/hooks/use-attachments";
import { canAttachTo, categoriesFor, formatSize, type AttachmentDocType } from "@/lib/attachments";
import { formatDate, localIsoDate } from "@/lib/locale-format";
import { cn } from "@/lib/utils";

/*
 * Pièces jointes d'une pièce (V138) : liste, dépôt (catégorie, commentaire), ouverture, suppression avec motif. Une pièce
 * jointe supprimée reste visible dans l'historique (archive) ; les contrôles (taille, types, pièce validée) sont ceux de la
 * base, dont les refus restent en français.
 */
export function Attachments({ docType, docId, compact = false }: { docType: AttachmentDocType; docId: string | null | undefined; compact?: boolean }) {
  const { t } = useTranslation("documents");
  const list = useAttachments(docType, docId);
  const cats = useAttachmentCategories();
  const access = useMyAccess();
  const perms = access.data?.permissions ?? [];
  const canAttach = canAttachTo(perms, docType);
  const upload = useUploadAttachment(docType, docId ?? "");
  const remove = useDeleteAttachment();
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [category, setCategory] = useState("");
  const [note, setNote] = useState("");
  const [showDeleted, setShowDeleted] = useState(false);
  const [dragging, setDragging] = useState(false);
  if (!docId) return null;
  const rows = list.data ?? [];
  const live = rows.filter((a) => !a.deleted_at);
  const deleted = rows.filter((a) => a.deleted_at);
  const options = categoriesFor((cats.data ?? []) as any[], docType);
  const idp = `att-${docType}`;
  const send = () => {
    if (!file) return;
    upload.mutate({ file, categoryId: category || null, note: note.trim() || null }, {
      onSuccess: () => { setFile(null); setNote(""); if (fileRef.current) fileRef.current.value = ""; },
    });
  };
  return (
    <section aria-label={t("attachment.title")} className="space-y-2 border-t border-border pt-3 text-xs" data-testid="attachments">
      <p className="font-medium flex items-center gap-1"><Paperclip className="w-3 h-3" />{t("attachment.title_count", { n: live.length })}</p>
      {live.length === 0 && !compact && <p className="text-muted-foreground">{t("attachment.none")}</p>}
      {live.length > 0 && (
        <Table aria-label={t("attachment.title")} className="w-full">
          <tbody>{live.map((a) => (
            <tr key={a.id} className="border-t border-border/50" data-testid="attachment-row">
              <td className="py-1"><Button variant="link" type="button" className="text-primary hover:underline text-left" onClick={() => openAttachment(a)}>{a.file_name}</Button>
                {a.note && <span className="text-muted-foreground"> — {a.note}</span>}</td>
              <td>{a.category_label ?? "—"}</td>
              <td className="text-right tabular-nums">{formatSize(Number(a.size_bytes))}</td>
              <td className="text-muted-foreground">{formatDate(localIsoDate(new Date(a.uploaded_at)))}{a.uploaded_by_name ? ` · ${a.uploaded_by_name}` : ""}</td>
              <td className="text-right">{canAttach && (
                <Button size="sm" variant="ghost" className="h-6 text-[10px]" data-testid="attachment-delete" disabled={remove.isPending}
                  onClick={async () => { const reason = (await appPrompt(t("attachment.delete_reason", { name: a.file_name }))); if (reason && reason.trim()) remove.mutate({ id: a.id, reason: reason.trim() }); }}>
                  {t("attachment.delete")}</Button>)}</td>
            </tr>))}</tbody>
        </Table>
      )}
      {deleted.length > 0 && (
        <div>
          <Button variant="link" type="button" className="text-muted-foreground hover:underline" onClick={() => setShowDeleted((v) => !v)}>
            {t(showDeleted ? "attachment.hide_deleted" : "attachment.show_deleted", { n: deleted.length })}</Button>
          {showDeleted && <ul className="mt-1 space-y-0.5 text-muted-foreground">{deleted.map((a) => (
            <li key={a.id}><span className="line-through">{a.file_name}</span> — {t("attachment.deleted_on", { date: formatDate(localIsoDate(new Date(a.deleted_at!))), reason: a.delete_reason })}</li>))}</ul>}
        </div>
      )}
      {canAttach && (
        <div data-testid="attachment-drop" className={cn("flex flex-wrap items-end gap-2 rounded-md border border-dashed border-input p-3", dragging && "border-primary bg-primary/5")}
          onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); setDragging(true); } }} onDragLeave={() => setDragging(false)}
          onDrop={(e) => { e.preventDefault(); setDragging(false); const dropped = e.dataTransfer.files[0]; if (!dropped) return; setFile(dropped); if (fileRef.current) fileRef.current.files = e.dataTransfer.files; }}>
          <p className="basis-full text-muted-foreground max-md:hidden">{file ? t("attachment.ready", { name: file.name }) : t("attachment.drop_hint")}</p>
          <div className="space-y-1"><Label className="text-xs" htmlFor={`${idp}-file`}>{t("attachment.file")}</Label>
            <Input id={`${idp}-file`} ref={fileRef} type="file" className="h-8 text-xs w-56" data-testid="attachment-file"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></div>
          <div className="space-y-1"><Label className="block text-xs" htmlFor={`${idp}-category`}>{t("attachment.category")}</Label>
            <select id={`${idp}-category`} className="h-8 px-2 rounded-md border border-input bg-background text-xs" value={category} data-testid="attachment-category"
              onChange={(e) => setCategory(e.target.value)}>
              <option value="">—</option>{options.map((c: any) => <option key={c.id} value={c.id}>{c.label}</option>)}</select></div>
          <div className="space-y-1"><Label className="text-xs" htmlFor={`${idp}-note`}>{t("attachment.comment")}</Label>
            <Input id={`${idp}-note`} className="h-8 text-xs w-40" value={note} onChange={(e) => setNote(e.target.value)} /></div>
          <Button size="sm" className="h-8 text-xs" disabled={!file || upload.isPending} onClick={send} data-testid="attachment-upload">{t("attachment.submit")}</Button>
        </div>
      )}
    </section>
  );
}
