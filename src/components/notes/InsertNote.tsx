import { lazy } from "react";
import { NotesGate } from "@/components/notes/NotesGate";
import { TEXT_TARGETS, type TextField } from "@/lib/note-insertion";

const InsertNotePopover = lazy(() => import("./InsertNotePopover"));

export interface InsertNoteProps {
  field: TextField;
  label: string;
  current: string;
  /** Reçoit le texte complet du champ : l'ancien, puis la note. */
  onInsert: (text: string) => void;
}

export function InsertNote(props: InsertNoteProps) {
  const { module } = TEXT_TARGETS[props.field];
  return <NotesGate module={module}>{() => <InsertNotePopover {...props} module={module} />}</NotesGate>;
}
