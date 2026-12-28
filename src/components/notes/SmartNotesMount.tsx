import { lazy, Suspense } from "react";
import { useNotesOpen } from "@/lib/smart-notes-panel";

const SmartNotesHost = lazy(() => import("./SmartNotesHost").then((m) => ({ default: m.SmartNotesHost })));

/** Seule partie de Smart Notes présente au premier écran : le reste n'est téléchargé qu'à la première ouverture. */
export function SmartNotesMount() {
  return useNotesOpen() ? <Suspense fallback={null}><SmartNotesHost /></Suspense> : null;
}
