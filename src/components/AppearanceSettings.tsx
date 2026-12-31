import { Palette } from "lucide-react";
import { Suspense, lazy, type RefObject } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogTrigger } from "@/components/ui/dialog";
import { useTranslation } from "react-i18next";

// Chargé à l'ouverture : ce dialogue ne fait pas partie du premier écran (budget du premier chargement).
const AppearanceContent = lazy(() => import("@/components/AppearanceContent"));

export function AppearanceButton() {
  const { t } = useTranslation();
  return <Dialog><DialogTrigger asChild>
    <Button type="button" variant="outline" className="gap-2"><Palette aria-hidden="true" />{t("appearance.button")}</Button>
  </DialogTrigger><Suspense fallback={null}><AppearanceContent /></Suspense></Dialog>;
}

export function AppearanceDialog({ open, onOpenChange, returnFocusRef }: {
  open: boolean; onOpenChange: (open: boolean) => void; returnFocusRef: RefObject<HTMLElement | null>;
}) {
  return <Dialog open={open} onOpenChange={onOpenChange}><Suspense fallback={null}>{open && <AppearanceContent returnFocusRef={returnFocusRef} />}</Suspense></Dialog>;
}
