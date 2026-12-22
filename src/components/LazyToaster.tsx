import { Suspense, lazy } from "react";

/**
 * Notifications chargées après le premier écran : sonner pesait environ 9 Ko gzip dans le budget d'entrée.
 * Les toasts émis pendant le chargement sont republiés au montage (`replayPendingToasts`).
 */
const Toaster = lazy(() => import("@/components/ui/sonner").then((m) => ({ default: m.Toaster })));

export function LazyToaster() {
  return <Suspense fallback={null}><Toaster /></Suspense>;
}
