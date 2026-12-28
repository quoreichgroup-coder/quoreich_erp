import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ListChecks, Pin, Plus, Search, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Calculator } from "@/components/notes/Calculator";
import { NoteEditor } from "@/components/notes/NoteEditor";
import { LAUNCHER_ID } from "@/components/notes/SmartNotesLauncher";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useLocaleFormat } from "@/hooks/use-locale-format";
import { useSmartNotes } from "@/hooks/use-smart-notes";
import { errorText } from "@/i18n/errors";
import { headline, isRefused, LIST_MAX, PAGE, type SmartNote } from "@/lib/smart-notes";
import { setNotesOpen } from "@/lib/smart-notes-panel";

const TAB = "mt-0 flex min-h-0 flex-1 flex-col data-[state=inactive]:hidden";

/** Panneau non modal : la page reste utilisable à côté. Plein écran au téléphone. */
export default function SmartNotesPanel({ module, userId }: { module: string; userId: string }) {
  const { t } = useTranslation("notes");
  const qc = useQueryClient();
  const panel = useRef<HTMLElement>(null);
  // `key` : chaque ouverture monte un éditeur neuf ; la première sauvegarde d'une note neuve ne le remonte pas.
  const [editing, setEditing] = useState<{ key: number; note: SmartNote | null } | null>(null);
  const edit = (note: SmartNote | null) => setEditing((e) => ({ key: (e?.key ?? 0) + 1, note }));
  const [tab, setTab] = useState("notes");
  const refresh = () => { void qc.invalidateQueries({ queryKey: ["smart-notes"] }); };

  useEffect(() => { panel.current?.focus(); }, []);
  const close = () => {
    setNotesOpen(false);
    document.getElementById(LAUNCHER_ID)?.focus();
  };

  return (
    <aside ref={panel} tabIndex={-1} aria-label={t("title")} data-testid="smart-notes-panel"
      onKeyDown={(event) => { if (event.key === "Escape" && !event.defaultPrevented) { event.preventDefault(); close(); } }}
      className="fixed inset-0 z-40 flex flex-col bg-card text-card-foreground shadow-lg outline-none sm:inset-auto sm:bottom-4 sm:right-4 sm:top-[4.5rem] sm:w-96 sm:rounded-lg sm:border sm:border-border">
      <header className="flex items-center justify-between gap-2 border-b border-border py-1.5 pl-4 pr-1.5">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold">{t("title")}</h2>
          <p className="text-xs text-muted-foreground">{t("private")}</p>
        </div>
        <Button type="button" variant="ghost" size="icon" className="size-11 shrink-0" aria-label={t("close")} onClick={close}>
          <X className="size-4" aria-hidden="true" />
        </Button>
      </header>
      {/* Les deux onglets restent montés : passer de l'un à l'autre ne perd ni la note ni le calcul en cours. */}
      <Tabs value={tab} onValueChange={setTab} className="flex min-h-0 flex-1 flex-col">
        <TabsList className="mx-3 mt-2 shrink-0"><TabsTrigger value="notes">{t("tab_notes")}</TabsTrigger><TabsTrigger value="calculator">{t("tab_calculator")}</TabsTrigger></TabsList>
        <TabsContent value="notes" forceMount className={TAB}>
          {editing
            ? <NoteEditor key={editing.key} note={editing.note} module={module} userId={userId} onSaved={refresh} onBack={() => setEditing(null)} />
            : <NoteList module={module} onOpen={edit} />}
        </TabsContent>
        <TabsContent value="calculator" forceMount className={TAB}><Calculator module={module} userId={userId} active={tab === "calculator"} /></TabsContent>
      </Tabs>
    </aside>
  );
}

function NoteList({ module, onOpen }: { module: string; onOpen: (note: SmartNote | null) => void }) {
  const { t } = useTranslation(["notes", "common"]);
  const { dateTime } = useLocaleFormat();
  const qc = useQueryClient();
  const [text, setText] = useState("");
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(PAGE);
  useEffect(() => {
    const timer = setTimeout(() => { setSearch(text.trim()); setLimit(PAGE); }, 300);
    return () => clearTimeout(timer);
  }, [text]);
  const { data, error, isPending, refetch } = useSmartNotes(module, search, limit);
  // Refus en cours d'usage : la fonctionnalité a pu être éteinte ou le droit retiré.
  useEffect(() => {
    if (!isRefused(error)) return;
    void qc.invalidateQueries({ queryKey: ["my-capabilities"] });
    void qc.invalidateQueries({ queryKey: ["my-access"] });
  }, [error, qc]);

  return <div className="flex min-h-0 flex-1 flex-col">
    <div className="flex items-center gap-2 p-3">
      <div className="relative min-w-0 flex-1">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <Input type="search" autoComplete="off" maxLength={100} className="pl-9" value={text} aria-label={t("search")} placeholder={t("search")}
          onChange={(event) => setText(event.target.value)} />
      </div>
      <Button type="button" onClick={() => onOpen(null)}><Plus className="mr-1 size-4" aria-hidden="true" />{t("new")}</Button>
    </div>
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-3">
      {error ? <div role="alert" className="space-y-2 text-sm">
        <p>{errorText(error)}</p>
        <Button type="button" size="sm" variant="outline" onClick={() => void refetch()}>{t("common:actions.retry")}</Button>
      </div> : isPending ? <p role="status" className="text-sm text-muted-foreground">{t("loading")}</p> : <>
        <p role="status" className="pb-2 text-xs text-muted-foreground">{data.total === 0 ? t(search ? "no_result" : "empty") : t("count", { count: data.total })}</p>
        <ul className="divide-y divide-border">
          {data.rows.map((note) => <li key={note.id}>
            <button type="button" onClick={() => onOpen(note)}
              className="flex min-h-11 w-full flex-col gap-0.5 rounded-md px-2 py-2.5 text-left hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <span className="flex w-full items-center gap-2 text-sm font-medium">
                <span className="min-w-0 flex-1 truncate">{headline(note) || t("untitled")}</span>
                {note.pinned && <><Pin className="size-3.5 shrink-0 text-primary" aria-hidden="true" /><span className="sr-only">{t("pinned")}</span></>}
              </span>
              <span className="flex items-center gap-2 text-xs text-muted-foreground">
                {dateTime(note.updated_at)}
                {note.checklist.length > 0 && <span className="inline-flex items-center gap-1"><ListChecks className="size-3.5" aria-hidden="true" />
                  {t("checklist_progress", { done: note.checklist.filter((i) => i.done).length, total: note.checklist.length })}</span>}
              </span>
            </button>
          </li>)}
        </ul>
        {data.total > data.rows.length && (limit < LIST_MAX
          ? <Button type="button" variant="outline" size="sm" className="mt-3 w-full" onClick={() => setLimit(Math.min(limit + PAGE, LIST_MAX))}>{t("more")}</Button>
          : <p className="mt-3 text-xs text-muted-foreground">{t("refine", { count: LIST_MAX })}</p>)}
      </>}
    </div>
  </div>;
}
