import { NotebookPen } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { useMyAccess } from "@/hooks/use-my-access";
import { useNotesModule } from "@/hooks/use-smart-notes";
import { setNotesOpen, useNotesOpen } from "@/lib/smart-notes-panel";

export const LAUNCHER_ID = "smart-notes-launcher";

function Launcher() {
  const { t } = useTranslation();
  const open = useNotesOpen();
  if (!useNotesModule()) return null;
  return <Button id={LAUNCHER_ID} type="button" variant="ghost" size="icon" className="shrink-0" aria-expanded={open}
    aria-label={t("smart_notes.open")} title={t("smart_notes.open")} onClick={() => setNotesOpen(!open)}>
    <NotebookPen className="size-4" aria-hidden="true" />
  </Button>;
}

/** Sans le droit d'usage : rien à l'écran et aucun appel. */
export function SmartNotesLauncher() {
  const { data } = useMyAccess();
  return data?.permissions.includes("notes.use") ? <Launcher /> : null;
}
