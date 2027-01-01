import { Suspense, lazy, useEffect, useRef, useSyncExternalStore } from "react";
import { useLocation } from "react-router-dom";
import { cancelAppDialogs, currentAppDialog, subscribeAppDialogs } from "@/lib/app-dialogs";

/** Hors du premier écran : la demande attend dans la file pendant le chargement, aucune n'est perdue. */
const loadDecision = () => import("@/components/AppDecision").then((m) => ({ default: m.AppDecision }));
const AppDecision = lazy(loadDecision);

export function AppDecisionDialogs() {
  const request = useSyncExternalStore(subscribeAppDialogs, currentAppDialog, () => null);
  const location = useLocation();
  const previousLocation = useRef(location.key);
  useEffect(() => {
    if (previousLocation.current !== location.key) { previousLocation.current = location.key; cancelAppDialogs(); }
  }, [location.key]);
  useEffect(() => { loadDecision().catch(() => undefined); return () => cancelAppDialogs(); }, []);
  return request ? <Suspense fallback={null}><AppDecision key={request.id} request={request} /></Suspense> : null;
}
