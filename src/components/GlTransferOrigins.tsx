import { useTranslation } from "react-i18next";
import { useGlTransferOrigins } from "@/hooks/use-gl-transfer";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { sourceLabel, statusLabel } from "@/lib/gl-labels";

import { formatNumber } from "@/lib/locale-format";
export function GlTransferOrigins({ entryId }: { entryId: string }) {
  const query = useGlTransferOrigins(entryId);
  const { t, i18n } = useTranslation("common");
  if (query.isPending) return <p role="status">{t("glTransfer.loading")}</p>;
  if (query.error) return <Alert variant="destructive"><AlertDescription>{t("glTransfer.originsError")} <Button variant="outline" onClick={() => void query.refetch()}>{t("glTransfer.retry")}</Button></AlertDescription></Alert>;
  if (!query.data?.length) return null;
  const fmt = (n: number) => formatNumber(Number(n), { maximumFractionDigits: 2 });
  return <section aria-label={t("glTransfer.origins")} className="flex min-w-0 flex-col gap-2">
    <h3 className="font-semibold">{t("glTransfer.origins")}</h3>
    <Accordion type="multiple">{query.data.map((origin) => <AccordionItem key={origin.id} value={origin.id}>
      <AccordionTrigger className="text-left">{origin.piece_number ?? origin.entry_number} · {origin.entry_date}</AccordionTrigger>
      <AccordionContent className="flex min-w-0 flex-col gap-2">
        <p>{sourceLabel(origin.source)} · {statusLabel(origin.status)}</p>
        {origin.description && <p>{origin.description}</p>}
        {origin.reversal_entry_id && <p>{t("glTransfer.originReversed")}</p>}
        <Table aria-label={`${t("glTransfer.origins")} ${origin.piece_number ?? origin.entry_number}`} mobileColumns={[
          { label: t("glTransfer.account"), kind: "primary", wide: true }, { label: t("glTransfer.debit") }, { label: t("glTransfer.credit") },
        ]}><TableHeader><TableRow><TableHead>{t("glTransfer.account")}</TableHead><TableHead>{t("glTransfer.debit")}</TableHead><TableHead>{t("glTransfer.credit")}</TableHead></TableRow></TableHeader>
          <TableBody>{origin.lines.map((line, i) => <TableRow key={i}><TableCell>{line.account_code} · {line.account_name}</TableCell><TableCell>{fmt(line.debit)}</TableCell><TableCell>{fmt(line.credit)}</TableCell></TableRow>)}</TableBody>
        </Table>
      </AccordionContent>
    </AccordionItem>)}</Accordion>
  </section>;
}
