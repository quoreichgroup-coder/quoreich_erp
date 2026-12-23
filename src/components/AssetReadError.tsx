import { AlertCircle } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

export function AssetReadError({ title, query }: {
  title: string;
  query: { error: unknown; isFetching?: boolean; refetch: () => unknown };
}) {
  const { t } = useTranslation("assets");
  const { error, isFetching, refetch } = query;
  const message = error && typeof error === "object" && "message" in error && typeof error.message === "string"
    ? error.message : undefined;

  return (
    <Alert variant="destructive">
      <AlertCircle className="h-4 w-4" />
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>
        {message && <p className="mb-2">{message}</p>}
        <Button type="button" size="sm" variant="outline" disabled={isFetching} onClick={() => void refetch()}>
          {isFetching ? t("shared.loading") : t("common:actions.retry")}
        </Button>
      </AlertDescription>
    </Alert>
  );
}
