import { useEffect } from "react";
import { NotebookPen } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { useMyAccess } from "@/hooks/use-my-access";
import { useNotesModule } from "@/hooks/use-smart-notes";
import { matchesShortcut, shortcutLabel, shortcutNotes, toggleNotes, usePanelState } from "@/lib/smart-notes-panel";

export const LAUNCHER_ID = "smart-notes-launcher";

function Launcher() {
  const { t } = useTranslation();
  const { open, compact, shortcut } = usePanelState();
  const available = Boolean(useNotesModule());
  // Le raccourci n'existe que là où le bouton existe, et jamais derrière une fenêtre modale.
  useEffect(() => {
    if (!available) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!matchesShortcut(event, shortcut) || document.querySelector('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]')) return;
      event.preventDefault();
      shortcutNotes();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [available, shortcut]);
  if (!available) return null;
  const keys = shortcutLabel(shortcut);
  return <Button id={LAUNCHER_ID} type="button" variant="ghost" size="icon" className="shrink-0 xl:w-auto xl:px-3" aria-expanded={open && !compact} aria-keyshortcuts={keys.replace(/ /g, "") || undefined}
    aria-label={t("smart_notes.open")} title={keys ? `${t("smart_notes.open")} (${keys})` : t("smart_notes.open")} onClick={toggleNotes}>
    <NotebookPen className="size-4" aria-hidden="true" />
    <span className="hidden xl:inline">{t("smart_notes.short")}</span>
  </Button>;
}

/** Sans le droit d'usage : rien à l'écran et aucun appel. */
export function SmartNotesLauncher() {
  const { data } = useMyAccess();
  return data?.permissions.includes("notes.use") ? <Launcher /> : null;
}
