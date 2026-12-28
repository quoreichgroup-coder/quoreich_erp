import { lazy, Suspense, useEffect } from "react";
import { useLocation } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { useMyAccess } from "@/hooks/use-my-access";
import { useNotesModule } from "@/hooks/use-smart-notes";
import { canAccessPage } from "@/lib/module-access";
import { setNotesOpen, useNotesOpen } from "@/lib/smart-notes-panel";

const SmartNotesPanel = lazy(() => import("./SmartNotesPanel"));

function OpenPanel({ userId }: { userId: string }) {
  const { data: access } = useMyAccess();
  const module = useNotesModule();
  const { pathname, search } = useLocation();
  if (!module || !access?.permissions.includes("notes.use") || !canAccessPage(`${pathname}${search}`, access)) return null;
  return <Suspense fallback={null}><SmartNotesPanel module={module} userId={userId} /></Suspense>;
}

/**
 * Panneau unique, monté hors des pages : il reste ouvert d'un écran à l'autre. Hors d'un module où Smart Notes est en
 * service, il est démonté et son contenu quitte la mémoire ; il revient sur l'écran autorisé suivant.
 */
export function SmartNotesHost() {
  const { user } = useAuth();
  const open = useNotesOpen();
  const userId = user?.id;
  useEffect(() => { if (!userId) setNotesOpen(false); }, [userId]);
  return open && userId ? <OpenPanel key={userId} userId={userId} /> : null;
}
