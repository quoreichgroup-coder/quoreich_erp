import { useEffect, useId, useRef, useState } from "react";
import { ArrowDown, ArrowLeft, ArrowUp, Calculator, Copy, Pin, PinOff, Plus, Redo2, Trash2, Undo2, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useNoteEditor } from "@/hooks/use-note-editor";
import { errorText } from "@/i18n/errors";
import { appConfirm } from "@/lib/app-dialogs";
import { CalcError, evaluate, expressionAt, formatExpression, formatResult, normalizeExpression, type CalcErrorCode, type CalcValue } from "@/lib/calculator";
import { setLeaveGuard } from "@/lib/smart-notes-leaving";
import { BODY_MAX, CHECKLIST_MAX, fromTemplate, ITEM_MAX, isBlank, isMissing, moveItem, NOTE_TEMPLATES, noteText, TITLE_MAX, type SmartNote } from "@/lib/smart-notes";

export function NoteEditor({ note, module, userId, onSaved, onBack }: {
  note: SmartNote | null; module: string; userId: string; onSaved: () => void; onBack: () => void;
}) {
  const { t } = useTranslation(["notes", "common"]);
  const editor = useNoteEditor(note, module, userId, onSaved);
  const { draft, state, change } = editor;
  const [removing, setRemoving] = useState(false);
  const title = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const focusItem = useRef<number | null>(null);
  const bodyId = useId();
  const body = useRef<HTMLTextAreaElement>(null);
  // Le calcul ne vaut que pour le texte exact où il a été fait : la moindre modification l'efface.
  const [calc, setCalc] = useState<{ body: string; start: number; end: number; expression: string; result?: CalcValue; error?: CalcErrorCode } | null>(null);
  const shown = calc?.body === draft.body ? calc : null;
  const calculate = () => {
    const base = { body: draft.body, start: 0, end: 0 };
    try {
      const target = expressionAt(draft.body, body.current?.selectionStart ?? 0, body.current?.selectionEnd ?? 0);
      const expression = normalizeExpression(target.source);
      setCalc({ ...base, start: target.start, end: target.end, expression, result: evaluate(expression) });
    } catch (error) {
      setCalc({ ...base, expression: "", error: error instanceof CalcError ? error.code : "invalid" });
    }
  };
  const equality = (c: { expression: string; result?: CalcValue }) =>
    c.result ? `${formatExpression(c.expression)} ${formatResult(c.result)}` : "";

  // Fermer ou revenir à la liste n'efface jamais un texte non enregistré sans l'accord de la personne.
  const leaving = useRef(false);
  const leave = async (then: () => void) => {
    if (!editor.unsaved()) { then(); return; }
    if (leaving.current) return;
    leaving.current = true;
    try {
      await editor.flush();
      if (editor.unsaved()) {
        if (!(await appConfirm(t("leave_confirm")))) return;
        editor.discard();
        onSaved();
      }
      then();
    } finally { leaving.current = false; }
  };
  useEffect(() => setLeaveGuard((then) => { void leave(then); }, editor));

  useEffect(() => { title.current?.focus(); }, []);
  useEffect(() => {
    if (focusItem.current === null) return;
    list.current?.querySelectorAll<HTMLInputElement>("input[data-item]")[focusItem.current]?.focus();
    focusItem.current = null;
  }, [draft.checklist.length]);

  const items = draft.checklist;
  const setItem = (index: number, patch: Partial<(typeof items)[number]>, typing = false) =>
    change({ checklist: items.map((item, i) => (i === index ? { ...item, ...patch } : item)) }, typing);
  const addItem = (index = items.length) => {
    if (items.length >= CHECKLIST_MAX) return;
    focusItem.current = index;
    change({ checklist: [...items.slice(0, index), { text: "", done: false }, ...items.slice(index)] });
  };

  const copy = async () => {
    try { await navigator.clipboard.writeText(noteText(draft)); toast.success(t("copied")); } catch { toast.error(t("copy_failed")); }
  };
  const remove = async () => {
    if (!isBlank(draft) && !(await appConfirm(t("delete_confirm")))) return;
    setRemoving(true);
    try { await editor.remove(); onBack(); } catch (error) { toast.error(errorText(error)); setRemoving(false); }
  };
  const abandon = async () => {
    if (!(await appConfirm(t(isMissing(editor.error) ? "leave_confirm" : "abandon_confirm")))) return;
    editor.discard();
    onSaved();
    onBack();
  };

  const tool = (label: string, Icon: typeof Copy, onClick: () => void, disabled = false, pressed?: boolean) =>
    <Button type="button" variant="ghost" size="icon" className="size-11 shrink-0 sm:size-9" aria-label={label} title={label} aria-pressed={pressed}
      disabled={disabled || removing} onClick={onClick}><Icon className="size-4" aria-hidden="true" /></Button>;

  return <div className="flex min-h-0 flex-1 flex-col">
    <div className="flex flex-wrap items-center border-b border-border px-1.5">
      {tool(t("back"), ArrowLeft, () => void leave(onBack))}
      <span role="status" data-testid="note-save-state" className="order-last min-h-5 w-full px-3 pb-1 text-xs text-muted-foreground sm:order-none sm:min-h-0 sm:w-auto sm:min-w-0 sm:flex-1 sm:truncate sm:px-1 sm:pb-0">{state === "idle" ? "" : t(`state.${state}`)}</span>
      {tool(t("undo"), Undo2, editor.undo, !editor.canUndo)}
      {tool(t("redo"), Redo2, editor.redo, !editor.canRedo)}
      {tool(t(draft.pinned ? "unpin" : "pin"), draft.pinned ? PinOff : Pin, () => change({ pinned: !draft.pinned }), false, draft.pinned)}
      {tool(t("copy"), Copy, () => void copy(), isBlank(draft))}
      {tool(t("delete"), Trash2, () => void remove())}
    </div>

    {state === "error" && <div role="alert" className="space-y-2 border-b border-border bg-destructive/10 p-3 text-sm">
      <p>{t("error_hint")}</p><p className="text-xs">{errorText(editor.error)}</p>
      <Button type="button" size="sm" variant="outline" onClick={() => void editor.flush()}>{t("common:actions.retry")}</Button>
    </div>}
    {state === "conflict" && <div role="alert" className="space-y-2 border-b border-border bg-warning/10 p-3 text-sm">
      <p>{t(isMissing(editor.error) ? "missing_hint" : "conflict_hint")}</p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" onClick={editor.saveAsNew}>{t("keep_as_new")}</Button>
        <Button type="button" size="sm" variant="outline" onClick={() => void abandon()}>{t("abandon")}</Button>
      </div>
    </div>}

    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain p-3">
      <Input ref={title} value={draft.title} maxLength={TITLE_MAX} autoComplete="off" aria-label={t("note_title")} placeholder={t("note_title")}
        className="shrink-0 font-medium" onChange={(event) => change({ title: event.target.value }, true)} />
      {/* Seulement dans une note neuve et vide : un modèle ne remplace jamais un texte. « Annuler » le retire. */}
      {!note && isBlank(draft) && <div role="group" aria-labelledby={`${bodyId}-templates`} className="flex shrink-0 flex-wrap items-center gap-2">
        <span id={`${bodyId}-templates`} className="w-full text-xs text-muted-foreground">{t("template.label")}</span>
        {NOTE_TEMPLATES.map((code) => <Button key={code} type="button" variant="outline" size="sm" className="min-h-11 sm:min-h-0" onClick={() => {
          change(fromTemplate(t(`template.${code}.title`), t(`template.${code}.body`), t(`template.${code}.items`)));
          title.current?.focus();
        }}>{t(`template.${code}.title`)}</Button>)}
      </div>}
      <label htmlFor={bodyId} className="sr-only">{t("note_body")}</label>
      <Textarea ref={body} id={bodyId} value={draft.body} maxLength={BODY_MAX} placeholder={t("note_body")} className="min-h-40 flex-1 resize-none"
        onChange={(event) => change({ body: event.target.value }, true)} />
      <div className="shrink-0 space-y-2">
        <Button type="button" variant="outline" size="sm" disabled={!draft.body.trim()} onClick={calculate}>
          <Calculator className="mr-1 size-4" aria-hidden="true" />{t("calc.in_note")}</Button>
        <div role="status" data-testid="note-calculation">{shown?.error
          ? <p className="text-sm text-destructive">{t(`calc.error.${shown.error}`)} {t("calc.in_note_hint")}</p>
          : shown && <div className="space-y-2 rounded-md bg-muted p-2 text-sm">
            <p className="break-words font-medium tabular-nums">{equality(shown)}</p>
            <p className="text-xs text-muted-foreground">{shown.result?.rounded ? `${t("calc.rounded")} ` : ""}{t("calc.indicative")}</p>
            <Button type="button" size="sm" onClick={() => change({ body: draft.body.slice(0, shown.start) + equality(shown) + draft.body.slice(shown.end) })}>{t("calc.insert")}</Button>
          </div>}</div>
      </div>
      <section aria-label={t("checklist")} className="shrink-0">
        <ul ref={list} className="space-y-1">
          {items.map((item, index) => <li key={index} className="flex items-center gap-1">
            <label className="flex h-11 w-7 shrink-0 cursor-pointer items-center justify-start sm:h-9"><Checkbox checked={item.done} aria-label={t("item_done", { number: index + 1 })} onCheckedChange={(done) => setItem(index, { done: done === true })} /></label>
            <Input data-item="" value={item.text} maxLength={ITEM_MAX} autoComplete="off" aria-label={t("item_text", { number: index + 1 })}
              className={item.done ? "min-w-0 flex-1 text-muted-foreground line-through" : "min-w-0 flex-1"}
              onChange={(event) => setItem(index, { text: event.target.value }, true)}
              onKeyDown={(event) => { if (event.key === "Enter" && !event.nativeEvent.isComposing) { event.preventDefault(); addItem(index + 1); } }} />
            {tool(t("item_up", { number: index + 1 }), ArrowUp, () => change({ checklist: moveItem(items, index, index - 1) }), index === 0)}
            {tool(t("item_down", { number: index + 1 }), ArrowDown, () => change({ checklist: moveItem(items, index, index + 1) }), index === items.length - 1)}
            {tool(t("item_remove", { number: index + 1 }), X, () => change({ checklist: items.filter((_, i) => i !== index) }))}
          </li>)}
        </ul>
        <Button type="button" variant="ghost" size="sm" className="mt-1" disabled={items.length >= CHECKLIST_MAX} onClick={() => addItem()}>
          <Plus className="mr-1 size-4" aria-hidden="true" />{t("item_add")}</Button>
      </section>
    </div>
  </div>;
}
