import { useTranslation } from "react-i18next";
import { useRef, useState } from "react";
import { Send } from "lucide-react";
import { TransferDialog } from "@/components/GlTransferPanel";
import { Button } from "@/components/ui/button";
import { useMyAccess } from "@/hooks/use-my-access";
import { useGlSelectionTransfer, type SelectionPreview } from "@/hooks/use-gl-transfer";
import { entryLabel, type GlEntry } from "@/lib/gl-entries";
import { dateFr } from "@/lib/document-pdf";
import { toast } from "sonner";
import { tr } from "@/i18n";

type Props = {
  /** Écritures en attente choisies, ou lots du grand livre dont on transfère tout ce qui attend. */
  entries?: Pick<GlEntry, "id" | "entry_number" | "piece_number" | "description" | "entry_date">[];
  batches?: string[];
  label: string; onDone?: () => void; prominent?: boolean; testId?: string;
};

/**
 * V494 : transfert au grand livre d'un lot ou d'écritures choisies. Même parcours que le transfert d'un module :
 * simuler, lire les comptes débités et crédités, confirmer. Rien ne s'affiche sans le droit de transfert.
 */
export function GlTransferSelection({ entries, batches, label, onDone, prominent, testId = "gl-transfer-selection" }: Props) {
  useTranslation("gl");
  const { data: access } = useMyAccess();
  const { simulate, transfer } = useGlSelectionTransfer();
  const [preview, setPreview] = useState<SelectionPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const inFlight = useRef(false);
  if (!access?.permissions.includes("accounting.transfer")) return null;
  const choice = { entries: entries?.map((e) => e.id), batches };
  const run = async (action: () => Promise<void>, inDialog: boolean) => {
    if (inFlight.current) return;
    inFlight.current = true; setError(null);
    try { await action(); } catch (e) {
      const message = e instanceof Error ? e.message : String((e as { message?: string })?.message ?? e);
      if (inDialog) setError(message); else toast.error(message);
    } finally { inFlight.current = false; }
  };
  const load = async () => { setPreview(await simulate.mutateAsync(choice)); };
  const names = new Map(entries?.map((e) => [e.id, [entryLabel(e).startsWith("ATT-") ? null : entryLabel(e), e.description].filter(Boolean).join(" · ") || e.entry_number]));
  const ranks = new Map([...(entries ?? [])].sort((a, b) => a.entry_date.localeCompare(b.entry_date) || a.entry_number.localeCompare(b.entry_number)).map((e, n) => [e.id, n]));
  return <>
    <Button ref={trigger} type="button" size="sm" variant={prominent ? "default" : "outline"} className="h-7 gap-1.5 text-xs" data-testid={testId}
      disabled={simulate.isPending || transfer.isPending} onClick={() => void run(load, false)}><Send className="h-3.5 w-3.5" /> {label}</Button>
    <TransferDialog preview={preview} error={error} busy={simulate.isPending || transfer.isPending} trigger={trigger} entryName={entries && ((id) => names.get(id))} entryRank={(id) => ranks.get(id) ?? -1}
      description={tr("gl:entries.transfer_description", { count: preview?.entry_count ?? 0 })}
      notice={preview && <>
        <p className="text-sm text-muted-foreground">{tr("gl:entries.all_or_nothing")}</p>
        {preview.older.count > 0 && <p role="note" className="rounded-md border border-warning/40 bg-warning/10 p-3 text-sm" data-testid="gl-transfer-older">
          {tr("gl:entries.older_pending", { count: preview.older.count, date: dateFr(preview.older.oldest ?? "") })}</p>}
      </>}
      onClose={() => { setPreview(null); setError(null); }} onResimulate={() => void run(load, true)}
      onConfirm={() => void run(async () => {
        const done = await transfer.mutateAsync({ ...choice, token: preview!.token });
        setPreview(null);
        toast.success(tr("gl:entries.transferred", { count: done.posted + done.grouped, batches: done.batches.map((b) => b.batch).join(", ") }));
        onDone?.();
      }, true)} />
  </>;
}
