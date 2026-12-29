import { Component, lazy, Suspense, type ReactNode } from "react";
import { tr } from "@/i18n";
import { setNotesOpen, useNotesOpen } from "@/lib/smart-notes-panel";

const SmartNotesHost = lazy(() => import("./SmartNotesHost").then((m) => ({ default: m.SmartNotesHost })));

/** Un panneau qui ne se télécharge pas (nouvelle version, réseau coupé) ou qui échoue se ferme seul : la page reste intacte. */
class NotesBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch() {
    setNotesOpen(false);
    // Chargé ici seulement : au premier écran, « sonner » coûterait 10 Ko pour une panne rare.
    void import("sonner").then(({ toast }) => toast.error(tr("common:smart_notes.failed")), () => {});
  }
  render() { return this.state.failed ? null : this.props.children; }
}

/** Seule partie de Smart Notes présente au premier écran : le reste n'est téléchargé qu'à la première ouverture. */
export function SmartNotesMount() {
  return useNotesOpen() ? <NotesBoundary><Suspense fallback={null}><SmartNotesHost /></Suspense></NotesBoundary> : null;
}
