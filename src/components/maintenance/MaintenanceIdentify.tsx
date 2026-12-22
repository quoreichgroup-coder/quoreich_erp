import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { maintenanceRead } from "@/hooks/use-maintenance";
import { codeFromScan, type MaintenanceEquipmentDetail } from "@/lib/maintenance";

import { tr } from "@/i18n";
/* Détecteur natif du navigateur (Chrome Android, Edge…) : aucune bibliothèque, absent ailleurs. */
type Detector = { detect: (source: HTMLVideoElement) => Promise<{ rawValue: string }[]> };
type DetectorClass = new (options: { formats: string[] }) => Detector;
const detectorClass = (): DetectorClass | undefined =>
  (globalThis as unknown as { BarcodeDetector?: DetectorClass }).BarcodeDetector;

/**
 * Identifier un équipement par son code : saisi, lu par une douchette (qui tape le code puis Entrée) ou, si le
 * navigateur sait lire les codes, par la caméra. Le code est résolu par la base dans la société active.
 */
export function IdentifyEquipmentDialog({ tenantId, initialCode, onFound, onClose }: {
  tenantId: string; initialCode?: string; onFound: (equipmentId: string) => void; onClose: () => void;
}) {
  const [code, setCode] = useState(initialCode ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [camera, setCamera] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const canScan = Boolean(detectorClass()) && Boolean(navigator.mediaDevices?.getUserMedia);

  const lookup = async (raw: string) => {
    const wanted = codeFromScan(raw);
    if (!wanted) { setError(tr("maintenance:messages.code_illisible_saisissez_le_code_de_l_equipement")); return; }
    setBusy(true); setError(null);
    try {
      const d = await maintenanceRead<MaintenanceEquipmentDetail>(tenantId, "read_equipment_detail", { code: wanted });
      if (!d?.equipment) setError(tr("maintenance:tpl.no_equipment_code", { code: wanted }));
      else if (!d.object) setError(tr("maintenance:tpl.not_described", { code: d.equipment.code, name: d.equipment.name }));
      else onFound(d.equipment.id);
    } catch (e) {
      setError(tr("maintenance:tpl.code_error", { code: wanted, error: e instanceof Error ? e.message : String(e) }));
    } finally {
      setBusy(false);
    }
  };

  // Lien d'étiquette ouvert par l'appareil photo du téléphone : la recherche part d'elle-même.
  const started = useRef(false);
  useEffect(() => {
    if (initialCode && !started.current) { started.current = true; void lookup(initialCode); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialCode]);

  useEffect(() => {
    if (!camera) return;
    const Detector = detectorClass();
    if (!Detector) return;
    let stream: MediaStream | null = null, timer = 0, stopped = false;
    const detector = new Detector({ formats: ["qr_code", "code_128", "code_39", "ean_13"] });
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
        if (stopped || !videoRef.current) return;
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
        const tick = async () => {
          if (stopped || !videoRef.current) return;
          const found = await detector.detect(videoRef.current).catch(() => []);
          if (found[0]?.rawValue) { setCamera(false); setCode(codeFromScan(found[0].rawValue)); void lookup(found[0].rawValue); return; }
          timer = window.setTimeout(tick, 300);
        };
        void tick();
      } catch {
        setError(tr("maintenance:messages.camera_indisponible_autorisez_la_ou_saisissez"));
        setCamera(false);
      }
    })();
    return () => { stopped = true; window.clearTimeout(timer); stream?.getTracks().forEach((t) => t.stop()); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [camera]);

  return <Dialog open onOpenChange={(open) => !open && onClose()}>
    <DialogContent>
      <DialogHeader><DialogTitle>{tr("maintenance:identify.identifier_un_equipement")}</DialogTitle></DialogHeader>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void lookup(code); }}>
        <div className="space-y-1">
          <Label htmlFor="eam-identify-code">{tr("maintenance:identify.code_de_l_equipement")}</Label>
          <Input id="eam-identify-code" value={code} autoFocus autoComplete="off" maxLength={500}
            onChange={(e) => { setCode(e.target.value); setError(null); }} />
          <p className="text-xs text-muted-foreground">{tr("maintenance:identify.saisissez_le_code_ou_lisez_l_etiquette_avec_une")}</p>
        </div>
        {camera && <video ref={videoRef} muted playsInline className="w-full rounded-md bg-muted" aria-label={tr("maintenance:identify.image_de_la_camera")} />}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <DialogFooter className="gap-2 sm:justify-between">
          {canScan ? <Button type="button" variant="outline" onClick={() => setCamera((c) => !c)}>
            {camera ? tr("maintenance:identify.arreter_la_camera") : tr("maintenance:identify.scanner_avec_la_camera")}</Button> : <span />}
          <Button type="submit" disabled={busy || !code.trim()}>{tr("maintenance:identify.ouvrir_la_fiche")}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}
