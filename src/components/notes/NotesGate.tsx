import { Suspense, type ReactNode } from "react";
import { useAuth } from "@/contexts/AuthContext";
import { useMyAccess } from "@/hooks/use-my-access";
import { useNotesModule } from "@/hooks/use-smart-notes";
import type { ModuleName } from "@/lib/module-catalog";

interface Props { module: ModuleName; children: (userId: string) => ReactNode }

function Available({ module, children }: Props) {
  const { user } = useAuth();
  return useNotesModule() === module && user ? <Suspense fallback={null}>{children(user.id)}</Suspense> : null;
}

/** Bouton Smart Notes posé à côté d'un champ déclaré. Sans le droit ou dans un module éteint : rien à l'écran et aucun appel. */
export function NotesGate(props: Props) {
  const { data } = useMyAccess();
  return data?.permissions.includes("notes.use") ? <Available {...props} /> : null;
}
