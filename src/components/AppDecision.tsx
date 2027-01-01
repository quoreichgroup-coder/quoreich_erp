import { useTranslation } from "react-i18next";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { finishAppDialog, type AppDialogRequest } from "@/lib/app-dialogs";
import { restoreFocus } from "@/lib/focus-return";

export function AppDecision({ request }: { request: AppDialogRequest }) {
  const { t } = useTranslation("common");
  const [value, setValue] = useState(request.initialValue);
  const opener = useRef(request.opener);
  const close = (accepted: boolean) => finishAppDialog(request.id, request.kind === "prompt" ? accepted ? value : null : accepted);
  if (request.kind === "confirm") return <AlertDialog open onOpenChange={open => { if (!open) close(false); }}>
    <AlertDialogContent onCloseAutoFocus={event => { event.preventDefault(); restoreFocus(opener.current, null); }}>
      <AlertDialogHeader><AlertDialogTitle>{t("decision.confirm_title")}</AlertDialogTitle><AlertDialogDescription className="whitespace-pre-wrap break-words">{request.message}</AlertDialogDescription></AlertDialogHeader>
      <AlertDialogFooter><AlertDialogCancel onClick={() => close(false)}>{t("actions.cancel")}</AlertDialogCancel><AlertDialogAction onClick={() => close(true)}>{t("decision.confirm")}</AlertDialogAction></AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>;
  return <Dialog open onOpenChange={open => { if (!open) close(false); }}><DialogContent returnFocusRef={opener}>
    <DialogHeader><DialogTitle>{request.kind === "alert" ? t("decision.information") : t("decision.complete_title")}</DialogTitle><DialogDescription className="whitespace-pre-wrap break-words">{request.message}</DialogDescription></DialogHeader>
    <form className="flex min-w-0 flex-col gap-4" onSubmit={event => { event.preventDefault(); close(true); }}>
      {request.kind === "prompt" && <div className="flex min-w-0 flex-col gap-2"><Label htmlFor="app-dialog-answer" className="sr-only">{request.message}</Label><Input id="app-dialog-answer" value={value} onChange={event => setValue(event.target.value)} /></div>}
      <DialogFooter>{request.kind === "prompt" && <Button type="button" variant="outline" onClick={() => close(false)}>{t("actions.cancel")}</Button>}<Button type="submit">{request.kind === "alert" ? t("decision.close") : t("decision.confirm")}</Button></DialogFooter>
    </form>
  </DialogContent></Dialog>;
}
