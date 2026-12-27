import { useEffect, useState, type RefObject } from "react";
import { Download, ExternalLink, Loader2, RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

export type PdfPreviewRequest = {
  id: string;
  title: string;
  fileName: string;
  load: () => Promise<Blob>;
};

type PreviewState = {
  request: PdfPreviewRequest;
  status: "loading" | "ready" | "error";
  url?: string;
};

async function validatePdf(blob: Blob): Promise<void> {
  if (!(blob instanceof Blob) || blob.type.split(";", 1)[0].trim().toLowerCase() !== "application/pdf") {
    throw new Error("Invalid PDF type");
  }
  const header = await new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => reader.result !== null && typeof reader.result !== "string" ? resolve(reader.result) : reject(new Error("Invalid PDF header"));
    reader.onerror = () => reject(reader.error ?? new Error("PDF could not be read"));
    reader.onabort = () => reject(new Error("PDF read cancelled"));
    reader.readAsArrayBuffer(blob.slice(0, 5));
  });
  const bytes = new Uint8Array(header);
  if (bytes.length !== 5 || bytes[0] !== 37 || bytes[1] !== 80 || bytes[2] !== 68 || bytes[3] !== 70 || bytes[4] !== 45) {
    throw new Error("Invalid PDF header");
  }
}

export function DocumentPdfPreview({ request, onClose, returnFocusRef }: {
  request: PdfPreviewRequest | null;
  onClose: () => void;
  returnFocusRef?: RefObject<HTMLElement | null>;
}) {
  const { t } = useTranslation("documents");
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<PreviewState | null>(null);

  useEffect(() => {
    if (!request) {
      setState(null);
      return;
    }
    let active = true;
    let url: string | null = null;
    setState({ request, status: "loading" });
    void (async () => {
      try {
        const blob = await request.load();
        if (!active) return;
        await validatePdf(blob);
        if (!active) return;
        url = URL.createObjectURL(blob);
        setState({ request, status: "ready", url });
      } catch {
        if (active) setState({ request, status: "error" });
      }
    })();
    return () => {
      active = false;
      if (url !== null) URL.revokeObjectURL(url);
    };
  }, [request, attempt]);

  const preview = state?.request === request ? state : null;
  const url = preview?.status === "ready" ? preview.url : undefined;

  return <Dialog open={request !== null} onOpenChange={open => { if (!open) onClose(); }}>
    {request && <DialogContent returnFocusRef={returnFocusRef}
      className="flex h-[calc(100dvh-1rem)] max-h-[calc(100dvh-1rem)] w-[calc(100%-1rem)] max-w-6xl flex-col gap-3 p-3 sm:h-[calc(100dvh-2rem)] sm:max-h-[calc(100dvh-2rem)] sm:w-[calc(100%-2rem)] sm:p-5">
      <DialogHeader className="pr-11">
        <DialogTitle>{t("pdfPreview.title", { title: request.title })}</DialogTitle>
        <DialogDescription>{t("pdfPreview.description")}</DialogDescription>
      </DialogHeader>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-md border border-border bg-muted/20">
        {url ? <iframe src={url} title={t("pdfPreview.frameTitle", { title: request.title })} className="h-full min-h-0 w-full flex-1 border-0" />
          : preview?.status === "error" ? <div className="flex flex-1 flex-col items-center justify-center gap-3 p-4 text-center">
            <p role="alert" className="text-sm text-destructive">{t("pdfPreview.error")}</p>
            <Button type="button" variant="outline" onClick={() => setAttempt(value => value + 1)}>
              <RefreshCw aria-hidden="true" className="mr-2 size-4" />{t("pdfPreview.retry")}
            </Button>
          </div> : <div role="status" className="flex flex-1 items-center justify-center gap-2 p-4 text-sm text-muted-foreground">
            <Loader2 aria-hidden="true" className="size-4 animate-spin" />{t("pdfPreview.loading")}
          </div>}
      </div>
      <DialogFooter className="flex-wrap">
        <Button type="button" variant="outline" onClick={onClose}>{t("pdfPreview.close")}</Button>
        {url && <>
          <Button asChild variant="outline"><a href={url} download={request.fileName}>
            <Download aria-hidden="true" className="mr-2 size-4" />{t("pdfPreview.download")}
          </a></Button>
          <Button asChild><a href={url} target="_blank" rel="noopener noreferrer">
            <ExternalLink aria-hidden="true" className="mr-2 size-4" />{t("pdfPreview.openToPrint")}
          </a></Button>
        </>}
      </DialogFooter>
    </DialogContent>}
  </Dialog>;
}
