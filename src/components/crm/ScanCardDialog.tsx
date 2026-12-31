import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Camera, FileUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { decodeCardFile, readCards, type BusinessCard } from "@/lib/vcard";

/* Détecteur natif du navigateur (Chrome sur Android, Edge…), absent ailleurs : reste alors le fichier de contact. */
type Detector = { detect: (source: HTMLVideoElement | ImageBitmap) => Promise<{ rawValue: string }[]> };
type DetectorClass = new (options: { formats: string[] }) => Detector;
const newDetector = () => {
  const Native = (globalThis as unknown as { BarcodeDetector?: DetectorClass }).BarcodeDetector;
  return Native ? new Native({ formats: ["qr_code"] }) : null;
};
const MAX_BYTES = 10 * 1024 * 1024;

/** Lire la carte d'une autre personne : caméra, image d'un QR ou fichier .vcf. Rien n'est enregistré ici. */
export function ScanCardDialog({ existing, onOpen, onCard, onClose }: {
  /** Contact de la société qui porte déjà cet e-mail. */
  existing: (email: string | null | undefined) => { id: string; full_name: string } | undefined;
  onOpen: (id: string) => void;
  onCard: (card: BusinessCard) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation("crm");
  const [detector] = useState(newDetector);
  const [camera, setCamera] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cards, setCards] = useState<BusinessCard[]>([]);
  const video = useRef<HTMLVideoElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const canScan = Boolean(detector && navigator.mediaDevices?.getUserMedia);

  function receive(text: string) {
    const found = readCards(text);
    setCards([]);
    if (!found.length) { setError(t("cards.not_a_card")); return; }
    setError(null);
    // Une seule carte, encore inconnue : la fiche préremplie s'ouvre tout de suite.
    if (found.length === 1 && !existing(found[0].email)) onCard(found[0]); else setCards(found);
  }

  async function readFile(file: File) {
    setCamera(false);
    if (file.size > MAX_BYTES) { setError(t("cards.too_big")); return; }
    try {
      if (!file.type.startsWith("image/")) { receive(decodeCardFile(await file.arrayBuffer())); return; }
      if (!detector) { setError(t("cards.no_reader")); return; }
      const image = await createImageBitmap(file);
      const codes = await detector.detect(image);
      image.close();
      receive(codes[0]?.rawValue ?? "");
    } catch { setError(t("cards.unreadable")); }
  }

  useEffect(() => {
    if (!camera || !detector) return;
    let stream: MediaStream | null = null, timer = 0, stopped = false;
    const stop = () => { stopped = true; window.clearTimeout(timer); stream?.getTracks().forEach((track) => track.stop()); };
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
        if (stopped || !video.current) { stop(); return; }
        video.current.srcObject = stream;
        await video.current.play();
        const look = async () => {
          if (stopped || !video.current) return;
          const [code] = await detector.detect(video.current).catch(() => []);
          if (stopped) return;
          if (code?.rawValue) { setCamera(false); receive(code.rawValue); return; }
          timer = window.setTimeout(look, 300);
        };
        void look();
      } catch { if (!stopped) { setError(t("cards.no_camera")); setCamera(false); } }
    })();
    return stop;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [camera]);

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="text-base">{t("cards.scan")}</DialogTitle>
          <DialogDescription className="text-xs">{t(canScan ? "cards.scan_help" : "cards.scan_help_file")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3 text-xs">
          <div className="flex flex-wrap gap-2">
            {canScan && (
              <Button type="button" size="sm" className="h-8 text-xs max-md:min-h-11" onClick={() => { setError(null); setCards([]); setCamera((on) => !on); }}>
                <Camera aria-hidden className="mr-1 h-3.5 w-3.5" />{t(camera ? "cards.stop_camera" : "cards.start_camera")}
              </Button>
            )}
            <Button type="button" size="sm" variant="outline" className="h-8 text-xs max-md:min-h-11" onClick={() => input.current?.click()}>
              <FileUp aria-hidden className="mr-1 h-3.5 w-3.5" />{t("cards.choose_file")}
            </Button>
            <input ref={input} type="file" hidden aria-label={t("cards.choose_file")} accept={detector ? ".vcf,text/vcard,text/x-vcard,image/*" : ".vcf,text/vcard,text/x-vcard"}
              onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ""; if (file) void readFile(file); }} />
          </div>
          {camera && <video ref={video} muted playsInline aria-label={t("cards.camera_view")} className="w-full rounded-md bg-muted" />}
          {error && <p role="alert" className="text-destructive">{error}</p>}
          {cards.length > 1 && <p role="status">{t("cards.several", { count: cards.length })}</p>}
          <ul className="space-y-2">
            {cards.map((card, i) => {
              const known = existing(card.email);
              return (
                <li key={i} className="space-y-2 rounded border p-2 [overflow-wrap:anywhere]">
                  <p><span className="font-medium">{card.full_name}</span>{card.company && ` · ${card.company}`}</p>
                  {known && <p role="status" className="text-warning">{t("cards.known", { email: card.email, name: known.full_name })}</p>}
                  <div className="flex flex-wrap gap-2">
                    {known && <Button type="button" size="sm" className="h-8 text-xs max-md:min-h-11" onClick={() => onOpen(known.id)}>{t("cards.open_known")}</Button>}
                    <Button type="button" size="sm" variant={known ? "outline" : "default"} className="h-8 text-xs max-md:min-h-11" onClick={() => onCard(card)}>{t("cards.use")}</Button>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      </DialogContent>
    </Dialog>
  );
}
