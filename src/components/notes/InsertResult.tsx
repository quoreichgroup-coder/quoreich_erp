import { lazy } from "react";
import { NotesGate } from "@/components/notes/NotesGate";
import { INSERT_TARGETS, type InsertField } from "@/lib/note-insertion";

const InsertResultPopover = lazy(() => import("./InsertResultPopover"));

export interface InsertResultProps {
  field: InsertField;
  /** Nom du champ, tel que l'écran le montre. */
  label: string;
  current: string;
  /** Précision propre à l'article choisi ; sinon celle du champ. */
  decimals?: number;
  /** Unité ou devise montrée dans l'aperçu. */
  suffix?: string;
  /** Écrit dans l'état du formulaire ouvert, comme une saisie au clavier. */
  onInsert: (text: string) => void;
}

export function InsertResult(props: InsertResultProps) {
  const { module } = INSERT_TARGETS[props.field];
  return <NotesGate module={module}>{(userId) => <InsertResultPopover {...props} module={module} userId={userId} />}</NotesGate>;
}
