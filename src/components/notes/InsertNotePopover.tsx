import { useEffect, useId, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { NotebookPen } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { useMarkUnsaved } from "@/components/maintenance/common/unsaved";
import type { InsertNoteProps } from "@/components/notes/InsertNote";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useSmartNotes } from "@/hooks/use-smart-notes";
import { errorText } from "@/i18n/errors";
import { appendText, TEXT_TARGETS } from "@/lib/note-insertion";
import { headline, noteText, type SmartNote } from "@/lib/smart-notes";

type Props = InsertNoteProps & { module: string };
const SHOWN = 4;

export default function InsertNotePopover(props: Props) {
  const { t } = useTranslation("notes");
  const [open, setOpen] = useState(false);
  const title = t("insert.open_note", { field: props.label });
  return <Popover modal open={open} onOpenChange={setOpen}>
    <PopoverTrigger asChild><Button type="button" variant="ghost" size="icon" className="size-11 shrink-0 sm:size-8" aria-label={title} title={title}>
      <NotebookPen className="size-4" aria-hidden="true" /></Button></PopoverTrigger>
    <PopoverContent align="end" collisionPadding={8} aria-label={title} data-testid="insert-note"
      className="max-h-[var(--radix-popover-content-available-height)] w-80 max-w-[calc(100vw-1rem)] space-y-2 overflow-y-auto p-3">
      <NoteForm {...props} onDone={() => setOpen(false)} />
    </PopoverContent>
  </Popover>;
}

/** Choisir une note → aperçu → confirmation → texte ajouté à la fin du champ. Rien n'est enregistré ni remplacé. */
function NoteForm({ field, label, current, onInsert, module, onDone }: Props & { onDone: () => void }) {
  const { t } = useTranslation("notes");
  const id = useId();
  const qc = useQueryClient();
  const markUnsaved = useMarkUnsaved();
  const [text, setText] = useState("");
  const [search, setSearch] = useState("");
  const [chosen, setChosen] = useState<SmartNote | null>(null);
  const [checking, setChecking] = useState(false);
  useEffect(() => { const timer = setTimeout(() => setSearch(text.trim()), 300); return () => clearTimeout(timer); }, [text]);
  const notes = useSmartNotes(module, search, SHOWN);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const added = chosen ? noteText(chosen) : "";
  const next = appendText(current, added);
  const excess = next.length - TEXT_TARGETS[field].max;

  const insert = async () => {
    // Le serveur revérifie l'activation et le droit au moment d'insérer.
    setChecking(true);
    const { error } = await notes.refetch();
    if (!mounted.current) return;
    setChecking(false);
    if (error) {
      void qc.invalidateQueries({ queryKey: ["my-capabilities"] });
      void qc.invalidateQueries({ queryKey: ["my-access"] });
      return;
    }
    onInsert(next);
    markUnsaved();
    toast.success(t("insert.done_note", { field: label }));
    onDone();
  };

  return <>
    <p className="text-sm font-semibold">{label}</p>
    {!chosen && <Input type="search" autoComplete="off" maxLength={100} value={text} aria-label={t("search")} placeholder={t("search")} onChange={(event) => setText(event.target.value)} />}
    {notes.error ? <p role="alert" className="text-sm text-destructive">{errorText(notes.error)}</p>
      : chosen ? <>
        <p id={`${id}-added`} className="text-xs text-muted-foreground">{t("insert.added")}</p>
        <p aria-labelledby={`${id}-added`} role="group" tabIndex={0}
          className="max-h-40 overflow-y-auto whitespace-pre-wrap break-words rounded-md bg-muted p-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{added}</p>
        {excess > 0 ? <p role="alert" className="text-sm text-destructive">{t("insert.too_long", { count: excess })}</p>
          : <p className="text-xs font-medium">{t("insert.visible")}</p>}
        <div className="flex gap-2">
          <Button type="button" variant="outline" onClick={() => setChosen(null)}>{t("insert.other_note")}</Button>
          <Button type="button" className="flex-1" disabled={checking || excess > 0} onClick={() => void insert()}>{t("insert.confirm_note")}</Button>
        </div>
        <p className="text-xs text-muted-foreground">{t("insert.not_saved")}</p>
      </> : notes.isPending ? <p role="status" className="text-sm text-muted-foreground">{t("loading")}</p>
        : notes.data.total === 0 ? <p role="status" className="text-sm text-muted-foreground">{t(search ? "no_result" : "empty")}</p>
          : <><ul aria-label={t("tab_notes")} className="divide-y divide-border">{notes.data.rows.slice(0, SHOWN).map((note) => <li key={note.id}>
            <button type="button" onClick={() => setChosen(note)}
              className="flex min-h-11 w-full items-center rounded-md px-2 text-left text-sm hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <span className="truncate">{headline(note) || t("untitled")}</span></button></li>)}</ul>
            {notes.data.total > SHOWN && <p className="text-xs text-muted-foreground">{t("insert.search_more", { count: notes.data.total })}</p>}</>}
  </>;
}
