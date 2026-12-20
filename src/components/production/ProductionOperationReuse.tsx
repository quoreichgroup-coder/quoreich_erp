import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { productionKeys, productionRoutingRequest } from "@/api/production";
import { Button } from "@/components/ui/button";
import type { ProductionRouting } from "@/lib/production";

type Source = { id: string; code: string; revision: number; row_version: number; position: number; name: string; post: string; setup_minutes: string; run_minutes: string };
export function ProductionOperationReuse({ tenant, routing, disabled, onCopy }: { tenant: string; routing: ProductionRouting; disabled: boolean;
  onCopy: (data: Record<string, unknown>) => void }) {
  const { t } = useTranslation("production");
  const [expanded, setExpanded] = useState(false);
  const [id, setId] = useState("");
  const options = useQuery({ queryKey: [...productionKeys.scope(tenant), "routings", "operation-options", routing.id, routing.row_version],
    enabled: expanded, retry: false, queryFn: () => productionRoutingRequest<{ rows: Source[] }>(tenant, "operation_options", { id: routing.id }) });
  const source = options.data?.rows.find(row => row.id === id);
  return <section className="space-y-2">
    <Button variant="outline" aria-expanded={expanded} disabled={disabled} onClick={() => setExpanded(!expanded)}>{t("reuse.open")}</Button>
    {expanded && <div className="space-y-2 rounded border p-3">
      {options.isError ? <div role="alert">{options.error.message} <Button variant="outline" onClick={() => void options.refetch()}>{t("retry")}</Button></div>
        : !options.data ? <p role="status">{t("routings.loading")}</p> : options.data.rows.length === 0 ? <p>{t("reuse.empty")}</p>
        : <label className="block">{t("reuse.source")}<select className="block w-full rounded border bg-background p-2" disabled={disabled} value={id} onChange={e => setId(e.target.value)}>
          <option value="">{t("routings.chooseSource")}</option>{options.data.rows.map(row => <option key={row.id} value={row.id}>{row.code} · {t("revision", { number: row.revision })} · {row.position} · {row.name}</option>)}
        </select></label>}
      {source && <><p>{t("reuse.preview", { post: source.post, setup: source.setup_minutes, run: source.run_minutes, base: routing.base_quantity, unit: routing.unit_name })}</p>
        <Button disabled={disabled || options.isFetching || options.isError} onClick={() => onCopy({ id: routing.id, row_version: routing.row_version,
          source_operation_id: source.id, source_routing_version: source.row_version })}>{t("reuse.append")}</Button></>}
    </div>}
  </section>;
}
