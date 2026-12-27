import type { ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { tr } from "@/i18n";

/** Ce qu'une liste vide affiche : chargement, lecture refusée, ou le message `children`. */
export function ARListState({ loading, error, children }: { loading?: boolean; error?: unknown; children: ReactNode }) {
  if (loading) return <Loader2 className="mx-auto h-5 w-5 animate-spin text-muted-foreground" aria-label={tr("receivables:common.loading")} />;
  if (error) return <span role="alert" className="text-destructive">{tr("receivables:common.unavailable", { message: (error as Error).message })}</span>;
  return children;
}
