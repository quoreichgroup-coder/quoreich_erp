import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useCrmLists } from "@/hooks/use-crm-data";

export type LostReason = { lost_reason_code: string; lost_reason?: string };

/** Motif de perte pris dans la liste de la société, avec une précision facultative. */
export function LostReasonDialog({ onConfirm, onCancel }: { onConfirm: (reason: LostReason) => void; onCancel: () => void }) {
  const { t } = useTranslation("crm");
  const { options } = useCrmLists();
  const [code, setCode] = useState("");
  const [detail, setDetail] = useState("");
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onCancel(); }}>
      <DialogContent className="w-[calc(100vw-1rem)] max-w-md p-4 sm:p-6">
        <DialogHeader>
          <DialogTitle>{t("detail.lost_reason")}</DialogTitle>
          <DialogDescription>{t("opportunities.lost_reason_prompt")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="crm-lost-code">{t("detail.lost_reason")}</Label>
            <Select value={code} onValueChange={setCode}>
              <SelectTrigger id="crm-lost-code"><SelectValue placeholder="—" /></SelectTrigger>
              <SelectContent>{options("lost_reason").map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="crm-lost-detail">{t("detail.lost_detail")}</Label>
            <Input id="crm-lost-detail" maxLength={500} value={detail} onChange={(e) => setDetail(e.target.value)} />
          </div>
        </div>
        <DialogFooter className="gap-2 sm:gap-0">
          <Button variant="outline" onClick={onCancel}>{t("common:actions.cancel")}</Button>
          <Button disabled={!code} onClick={() => onConfirm({ lost_reason_code: code, ...(detail.trim() ? { lost_reason: detail.trim() } : {}) })}>{t("common:decision.confirm")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
