import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { GripVertical, ListChecks, Maximize2, Minimize2, Minus, MoveDiagonal2, PanelBottomOpen, Pin, Plus, Search, Settings2, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Calculator } from "@/components/notes/Calculator";
import { NoteEditor } from "@/components/notes/NoteEditor";
import { LAUNCHER_ID } from "@/components/notes/SmartNotesLauncher";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useLocaleFormat } from "@/hooks/use-locale-format";
import { usePanelFrame } from "@/hooks/use-panel-frame";
import { useSmartNotes } from "@/hooks/use-smart-notes";
import { errorText } from "@/i18n/errors";
import { headline, isRefused, LIST_MAX, PAGE, type SmartNote } from "@/lib/smart-notes";
import { leaveNote } from "@/lib/smart-notes-leaving";
import { cn } from "@/lib/utils";
import { PANEL_ID, setNotesCompact, setNotesOpen, setPanelPrefs, shortcutLabel, SHORTCUTS, usePanelState, type Shortcut } from "@/lib/smart-notes-panel";

const TAB = "mt-0 flex min-h-0 flex-1 flex-col data-[state=inactive]:hidden";

const ICON = "size-11 shrink-0 sm:size-8";

/**
 * Panneau non modal : la page reste utilisable à côté. Plein écran au téléphone ; ailleurs il se déplace, se redimensionne et
 * s'agrandit. Réduit, il garde son contenu monté : ni la saisie ni la sauvegarde en cours ne sont perdues.
 */
export default function SmartNotesPanel({ module, userId }: { module: string; userId: string }) {
  const { t } = useTranslation("notes");
  const qc = useQueryClient();
  const panel = useRef<HTMLElement>(null);
  // `key` : chaque ouverture monte un éditeur neuf ; la première sauvegarde d'une note neuve ne le remonte pas.
  const [editing, setEditing] = useState<{ key: number; note: SmartNote | null } | null>(null);
  const edit = (note: SmartNote | null) => setEditing((e) => ({ key: (e?.key ?? 0) + 1, note }));
  const [tab, setTab] = useState("notes");
  const { compact, shortcut, frame: moved } = usePanelState();
  const [expanded, setExpanded] = useState(false);
  const { floating, frame, move, resize } = usePanelFrame(panel);
  const free = floating && !expanded;
  const refresh = () => { void qc.invalidateQueries({ queryKey: ["smart-notes"] }); };

  useEffect(() => { panel.current?.focus(); }, []);
  const close = () => leaveNote(() => {
    setNotesOpen(false);
    document.getElementById(LAUNCHER_ID)?.focus();
  });

  return (
    <aside ref={panel} id={PANEL_ID} tabIndex={-1} aria-label={t("title")} data-testid="smart-notes-panel"
      onKeyDown={(event) => { if (event.key === "Escape" && !event.defaultPrevented) { event.preventDefault(); close(); } }}
      style={free && frame ? { left: frame.x, top: frame.y, width: frame.w, height: compact ? undefined : frame.h } : undefined}
      className={cn("fixed z-40 flex flex-col bg-card text-card-foreground shadow-lg outline-none sm:rounded-lg sm:border sm:border-border",
        compact ? "inset-x-0 bottom-0 border-t border-border sm:inset-x-auto sm:bottom-auto" : "inset-0 sm:inset-auto",
        expanded && !compact ? "sm:inset-x-4 sm:bottom-4 sm:top-[4.5rem]" : !(free && frame) && "sm:right-4 sm:top-[4.5rem] sm:w-96",
        !compact && !expanded && !(free && frame) && "sm:bottom-4")}>
      <header {...(free ? move : {})} className={cn("flex items-center gap-1 py-1.5 pl-4 pr-1.5", !compact && "border-b border-border", free && "cursor-move touch-none select-none sm:pl-1.5")}>
        {free && <Button type="button" data-handle="" variant="ghost" size="icon" className={cn(ICON, "cursor-move")} aria-label={t("panel.move")} title={t("panel.move")}>
          <GripVertical className="size-4" aria-hidden="true" /></Button>}
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-sm font-semibold">{t("title")}</h2>
          <p className="truncate text-xs text-muted-foreground">{t("private")}</p>
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button type="button" variant="ghost" size="icon" className={cn(ICON, "hidden sm:inline-flex")} aria-label={t("panel.options")} title={t("panel.options")}>
            <Settings2 className="size-4" aria-hidden="true" /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuLabel>{t("panel.shortcut")}</DropdownMenuLabel>
            <DropdownMenuRadioGroup value={shortcut} onValueChange={(value) => setPanelPrefs({ shortcut: value as Shortcut })}>
              {SHORTCUTS.map((s) => <DropdownMenuRadioItem key={s} value={s}>{shortcutLabel(s) || t("panel.shortcut_off")}</DropdownMenuRadioItem>)}
            </DropdownMenuRadioGroup>
            <DropdownMenuSeparator />
            <DropdownMenuItem disabled={!moved} onSelect={() => setPanelPrefs({ frame: null })}>{t("panel.reset")}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <Button type="button" variant="ghost" size="icon" className={ICON} aria-expanded={!compact} aria-label={t(compact ? "panel.restore" : "panel.reduce")} title={t(compact ? "panel.restore" : "panel.reduce")}
          onClick={() => setNotesCompact(!compact)}>{compact ? <PanelBottomOpen className="size-4" aria-hidden="true" /> : <Minus className="size-4" aria-hidden="true" />}</Button>
        {floating && !compact && <Button type="button" variant="ghost" size="icon" className={ICON} aria-label={t(expanded ? "panel.shrink" : "panel.expand")} title={t(expanded ? "panel.shrink" : "panel.expand")}
          onClick={() => setExpanded(!expanded)}>{expanded ? <Minimize2 className="size-4" aria-hidden="true" /> : <Maximize2 className="size-4" aria-hidden="true" />}</Button>}
        <Button type="button" variant="ghost" size="icon" className={ICON} aria-label={t("close")} title={t("close")} onClick={close}>
          <X className="size-4" aria-hidden="true" />
        </Button>
      </header>
      {/* Les deux onglets restent montés : passer de l'un à l'autre ne perd ni la note ni le calcul en cours. */}
      <Tabs value={tab} onValueChange={setTab} className={cn("min-h-0 flex-1 flex-col", compact ? "hidden" : "flex")}>
        <TabsList className="mx-3 mt-2 shrink-0"><TabsTrigger value="notes">{t("tab_notes")}</TabsTrigger><TabsTrigger value="calculator">{t("tab_calculator")}</TabsTrigger></TabsList>
        <TabsContent value="notes" forceMount className={TAB}>
          {editing
            ? <NoteEditor key={editing.key} note={editing.note} module={module} userId={userId} onSaved={refresh} onBack={() => setEditing(null)} />
            : <NoteList module={module} onOpen={edit} />}
        </TabsContent>
        <TabsContent value="calculator" forceMount className={TAB}><Calculator module={module} userId={userId} active={tab === "calculator"} /></TabsContent>
      </Tabs>
      {free && !compact && <button type="button" data-handle="" {...resize} aria-label={t("panel.resize")} title={t("panel.resize")}
        className="absolute bottom-0 left-0 flex size-6 cursor-nesw-resize touch-none items-end justify-start rounded-bl-lg rounded-tr-md bg-card p-0.5 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <MoveDiagonal2 className="size-3.5 -scale-x-100" aria-hidden="true" /></button>}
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
