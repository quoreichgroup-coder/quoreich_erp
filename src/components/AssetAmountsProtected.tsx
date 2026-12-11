import { LockKeyhole } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

export function AssetAmountsProtected() {
  return (
    <Alert role="status">
      <LockKeyhole className="size-4" />
      <AlertTitle>Montants protégés</AlertTitle>
      <AlertDescription>Les montants, graphiques et taux financiers nécessitent le droit de consultation des montants.</AlertDescription>
    </Alert>
  );
}
