/** Lot E5 : boutons « Job card » (aperçu PDF paysage) et « Job card (Excel) » sur l'ordre ouvert. */
import { useEffect, useId, useRef, useState } from "react";
import { ClipboardList, Download } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { DocumentPdfPreview, type PdfPreviewRequest } from "@/components/DocumentPdfPreview";
import { companyIdentityForPrint } from "@/lib/company-identity";
import { maintenanceRead } from "@/hooks/use-maintenance";
import { jobCardModel, type JobCardData } from "@/lib/maintenance-job-card";
import { permitLine, type PermitsData } from "@/lib/maintenance-permits";
import { warrantyNotice, type WarrantiesData } from "@/lib/maintenance-warranties";
import type { MaintenanceOrder } from "@/lib/maintenance";
import { downloadXlsx } from "@/lib/xlsx";
import { tr } from "@/i18n";

/** Données terrain lues au moment de l'impression : compteurs et affectations à jour. */
async function prepare(tenantId: string, order: MaintenanceOrder) {
  const [card, company, warranties, permits] = await Promise.all([
    maintenanceRead<JobCardData>(tenantId, "read_job_card", { id: order.id }), companyIdentityForPrint(),
    // La garantie est un rappel : si sa lecture échoue, la job card s'imprime quand même, sans cette ligne.
    maintenanceRead<WarrantiesData>(tenantId, "read_warranties", { equipment_id: order.equipment_id }).catch(() => undefined),
    // Permis illisible : la fiche s'imprime, la base refuse de toute façon un départ sans permis.
    maintenanceRead<PermitsData>(tenantId, "read_permits", { work_order_id: order.id }).catch(() => undefined)]);
  return { model: jobCardModel(order, card, warrantyNotice(warranties), permitLine(permits)), company };
}

/** V468 : aperçu de la job card sans les boutons, ouvert depuis la carte « Mes travaux ». */
export function JobCardPreview({ tenantId, order, onClose }: { tenantId: string; order: MaintenanceOrder; onClose: () => void }) {
  const id = useId();
  const [request] = useState<PdfPreviewRequest>(() => ({ id, title: `${tr("maintenance:job_card.title")} ${order.number}`,
    fileName: `${tr("maintenance:job_card.file")}-${order.number}.pdf`,
    load: async () => {
      const [{ model, company }, { jobCardBlob }] = await Promise.all([prepare(tenantId, order), import("@/lib/maintenance-job-card-pdf")]);
      return jobCardBlob(model, company);
    } }));
  return <DocumentPdfPreview request={request} onClose={onClose} />;
}

export function JobCardButtons({ tenantId, order, openSignal = 0 }: {
  tenantId: string; order: MaintenanceOrder;
  /** V467 : « Libérer et imprimer ». Chaque nouvelle valeur ouvre l'aperçu, une fois l'ordre relu après sa libération. */
  openSignal?: number;
}) {
  const [request, setRequest] = useState<PdfPreviewRequest | null>(null);
  const initiator = useRef<HTMLButtonElement>(null);
  const id = useId();
  const fileName = `${tr("maintenance:job_card.file")}-${order.number}`;
  function preview() {
    setRequest({ id, title: `${tr("maintenance:job_card.title")} ${order.number}`, fileName: `${fileName}.pdf`,
      load: async () => {
        const [{ model, company }, { jobCardBlob }] = await Promise.all([prepare(tenantId, order), import("@/lib/maintenance-job-card-pdf")]);
        return jobCardBlob(model, company);
      } });
  }
  const opened = useRef(0);
  useEffect(() => {
    if (openSignal === opened.current || order.status === "draft") return;
    opened.current = openSignal;
    preview();
    // L'aperçu suit le signal et le statut ; « preview » lit l'ordre courant au moment de l'appel.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openSignal, order.status]);
  async function excel() {
    try {
      const [{ model, company }, { jobCardXlsxBytes }] = await Promise.all([prepare(tenantId, order), import("@/lib/maintenance-job-card-pdf")]);
      downloadXlsx(jobCardXlsxBytes(model, company), fileName);
      toast.success(tr("maintenance:job_card.excel_done"), { description: `${fileName}.xlsx` });
    } catch (error) {
      toast.error(tr("maintenance:job_card.loading_error"), { description: error instanceof Error ? error.message : undefined });
    }
  }
  return <>
    <div className="flex flex-wrap items-center gap-1" data-testid="eam-job-card">
      <Button ref={initiator} type="button" size="sm" variant="outline" className="gap-1 text-xs max-md:min-h-11" onClick={preview}
        data-testid="eam-job-card-preview">
        <ClipboardList className="size-3" aria-hidden /> {tr("maintenance:job_card.button")}
      </Button>
      <Button type="button" size="sm" variant="ghost" className="gap-1 text-xs max-md:min-h-11" onClick={() => void excel()}
        data-testid="eam-job-card-xlsx">
        {/* Nom accessible = texte visible précédé du nom du document (WCAG 2.5.3, règle axe label-content-name-mismatch). */}
        <Download className="size-3" aria-hidden /><span className="sr-only">{tr("maintenance:job_card.button")} </span>Excel
      </Button>
    </div>
    <DocumentPdfPreview request={request} onClose={() => setRequest(null)} returnFocusRef={initiator} />
  </>;
}
