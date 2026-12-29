import { lazy, Suspense, useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import { toast } from "sonner";
import { useAuth } from "@/contexts/AuthContext";
import { useMyAccess } from "@/hooks/use-my-access";
import { useNotesModule } from "@/hooks/use-smart-notes";
import { tr } from "@/i18n";
import { canAccessPage } from "@/lib/module-access";
import { flushNote, noteUnsaved } from "@/lib/smart-notes-leaving";
import { setNotesOpen, useNotesOpen } from "@/lib/smart-notes-panel";

const SmartNotesPanel = lazy(() => import("./SmartNotesPanel"));

function OpenPanel({ userId }: { userId: string }) {
  const { data: access } = useMyAccess();
  const module = useNotesModule();
  const { pathname, search } = useLocation();
  const here = module && access?.permissions.includes("notes.use") && canAccessPage(`${pathname}${search}`, access) ? module : undefined;
  const [last, setLast] = useState(here);
  if (here && here !== last) setLast(here);
  // Hors service ici, mais un texte n'est pas confirmé : le panneau reste monté, invisible, au lieu de le détruire.
  const held = !here && Boolean(last) && noteUnsaved();
  const [, refresh] = useState(0);
  useEffect(() => {
    if (!held) return;
    let current = true;
    void flushNote().then(() => {
      if (!current) return;
      if (noteUnsaved()) toast.warning(tr("notes:kept_hidden"));
      else refresh((n) => n + 1);
    });
    return () => { current = false; };
  }, [held]);
  const shown = here ?? (held ? last : undefined);
  if (!shown) return null;
  return <div className={here ? "contents" : "hidden"}><Suspense fallback={null}><SmartNotesPanel module={shown} userId={userId} /></Suspense></div>;
}

/**
 * Panneau unique, monté hors des pages : il reste ouvert d'un écran à l'autre. Hors d'un module où Smart Notes est en
 * service, il est démonté et son contenu quitte la mémoire, dès que la note ouverte est enregistrée ; il revient sur
 * l'écran autorisé suivant.
 */
export function SmartNotesHost() {
  const { user } = useAuth();
  const open = useNotesOpen();
  const userId = user?.id;
  useEffect(() => { if (!userId) setNotesOpen(false); }, [userId]);
  return open && userId ? <OpenPanel key={userId} userId={userId} /> : null;
}
