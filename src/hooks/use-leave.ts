import { useNavigate } from "react-router-dom";
import { appConfirm } from "@/lib/app-dialogs";
import { tr } from "@/i18n";

/** Quitter une fiche par un bouton : même question que la croix du panneau quand une saisie serait perdue. */
export function useLeave(dirty: boolean) {
  const navigate = useNavigate();
  return async (to: string | (() => void)) => {
    if (dirty && !(await appConfirm(tr("common:side_panel.unsaved")))) return;
    if (typeof to === "string") navigate(to); else to();
  };
}
