import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Download, FileText, Image, Printer } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { CardPreview } from "@/components/crm/CardPreview";
import { cardPng, downloadFile, printerPdf, sheetPdf, type CardStyle, type ReadyCard } from "@/lib/card-render";
import { buildVCard, cardFileName, type BusinessCard } from "@/lib/vcard";

/** Sans modèle de société (carte d'un contact) : sobre, sans logo. */
const NEUTRAL: CardStyle = { template: "classic", color: "#374151", logo: null };

/** Une carte et son QR code : la personne en face le scanne et enregistre le contact, sans Internet. */
export function CardDialog({ title, card, style, canDownload, downloadHint, onClose, children }: {
  title: string;
  /** Absente tant qu'il manque un nom ou que la carte se charge. */
  card: BusinessCard | null;
  /** Modèle, couleur et logo de la société ; présents, la carte se télécharge aussi en PDF à imprimer. */
  style?: CardStyle;
  canDownload: boolean;
  downloadHint?: string;
  onClose: () => void;
  children?: React.ReactNode;
}) {
  const { t } = useTranslation("crm");
  const [qr, setQr] = useState<{ text: string; url: string } | null>(null);
  const [failed, setFailed] = useState(false);
  const [print, setPrint] = useState<ReadyCard | null>(null);
  const [busy, setBusy] = useState(false);
  const text = card ? buildVCard(card) : "";
  useEffect(() => {
    if (!text) return;
    let stale = false;
    setFailed(false);
    // qrcode se charge à la demande, hors du premier écran.
    import("qrcode").then(({ default: QRCode }) => QRCode.toDataURL(text, { width: 720, margin: 3, errorCorrectionLevel: "M" }))
      .then((url) => { if (!stale) setQr({ text, url }); }, () => { if (!stale) setFailed(true); });
    return () => { stale = true; };
  }, [text]);
  const ready = qr?.text === text && Boolean(text);
  const file = cardFileName(card?.full_name ?? "");

  async function savePrint(make: (ready: ReadyCard) => Promise<Blob>, name: string) {
    if (!print) return;
    setBusy(true);
    try { downloadFile(await make(print), name); } catch { toast.error(t("cards.image_failed")); } finally { setBusy(false); }
  }
  const printable = [
    { key: "image", icon: Image, make: cardPng, name: `${file}.png` },
    ...(style ? [{ key: "printer", icon: FileText, make: printerPdf, name: `${file}-imprimeur.pdf` }, { key: "sheet", icon: Printer, make: sheetPdf, name: `${file}-a4.pdf` }] : []),
  ];

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="text-base">{title}</DialogTitle>
          <DialogDescription className="text-xs">{t("cards.how")}</DialogDescription>
        </DialogHeader>
        {card && (
          <div className="space-y-3 rounded-lg border p-3 text-center text-xs" data-testid="crm-card">
            <div className="[overflow-wrap:anywhere]">
              <p className="font-display text-lg font-semibold">{card.full_name}</p>
              {card.position && <p>{card.position}</p>}
              {card.company && <p className="font-medium">{card.company}</p>}
            </div>
            {failed ? <p role="alert" className="text-destructive">{t("cards.qr_failed")}</p>
              : ready ? <img src={qr.url} alt={t("cards.qr_alt", { name: card.full_name })} className="mx-auto w-full max-w-60 rounded" />
                : <div role="status" className="mx-auto aspect-square w-full max-w-60 animate-pulse rounded bg-muted"><span className="sr-only">{t("shared.loading")}</span></div>}
            <div className="text-muted-foreground [overflow-wrap:anywhere]">
              {[card.phone, card.email, card.address, card.website].filter(Boolean).map((line) => <p key={line}>{line}</p>)}
            </div>
            <div className="flex flex-wrap justify-center gap-2">
              <Button type="button" size="sm" variant="outline" className="h-8 text-xs max-md:min-h-11" disabled={!canDownload} title={downloadHint}
                onClick={() => downloadFile(new Blob([text], { type: "text/vcard;charset=utf-8" }), `${file}.vcf`)}>
                <Download aria-hidden className="mr-1 h-3.5 w-3.5" />{t("cards.file")}
              </Button>
            </div>
          </div>
        )}
        {children}
        {card && (
          <section className="space-y-3 rounded-lg border p-3 text-xs" aria-labelledby="crm-card-print">
            <h3 id="crm-card-print" className="text-sm font-semibold">{t("cards.print")}</h3>
            <CardPreview card={card} style={style ?? NEUTRAL} onReady={setPrint} />
            <div className="flex flex-wrap gap-2">
              {printable.map(({ key, icon: Icon, make, name }) => (
                <Button key={key} type="button" size="sm" variant="outline" className="h-8 text-xs max-md:min-h-11" disabled={!print || busy || !canDownload} title={downloadHint} onClick={() => void savePrint(make, name)}>
                  <Icon aria-hidden className="mr-1 h-3.5 w-3.5" />{t(`cards.${key}`)}
                </Button>
              ))}
            </div>
            {style && <p className="text-[11px] text-muted-foreground">{t("cards.print_help")}</p>}
          </section>
        )}
      </DialogContent>
    </Dialog>
  );
}
