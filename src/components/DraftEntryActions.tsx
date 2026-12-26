import { Link } from "react-router-dom";
import { Pencil, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useDeleteJournalEntry } from "@/hooks/use-journal-data";
import { useMyAccess } from "@/hooks/use-my-access";
import { appConfirm } from "@/lib/app-dialogs";
import { entryLabel, isDeletableDraft, isPostableDraft, type GlEntry } from "@/lib/gl-entries";
import { editEntryPath } from "@/lib/gl-entry-batches";
import { tr } from "@/i18n";

/** Corriger ou supprimer un brouillon d'écriture manuelle (V496). Rien ne s'affiche pour une autre écriture ou sans droit. */
export function DraftEntryActions({ entry, onLeave }: { entry: GlEntry; onLeave: () => void }) {
  const { data: access } = useMyAccess();
  const remove = useDeleteJournalEntry();
  if (!isPostableDraft(entry) || !access?.roles?.some((r) => r === "admin" || r === "accountant")) return null;
  return (
    <span className="inline-flex flex-wrap gap-1.5">
      <Button asChild size="sm" variant="outline" className="gap-1 text-xs"><Link to={editEntryPath(entry.id)} onClick={onLeave} data-testid="je-edit"><Pencil className="h-3 w-3" /> {tr("gl:entries.edit")}</Link></Button>
      {isDeletableDraft(entry) && <Button size="sm" variant="ghost" className="gap-1 text-xs text-destructive" data-testid="je-delete" disabled={remove.isPending}
        onClick={async () => { if (await appConfirm(tr("gl:entries.confirm_delete", { number: entryLabel(entry), label: entry.description ?? "" }))) remove.mutate(entry.id, { onSuccess: onLeave }); }}>
        <Trash2 className="h-3 w-3" /> {tr("gl:entries.delete")}</Button>}
    </span>
  );
}
