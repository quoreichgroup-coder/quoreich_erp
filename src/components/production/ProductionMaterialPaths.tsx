import { useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { formatProductionFraction, type ProductionContribution, type ProductionVersionCalculation } from "@/lib/production";

export function ProductionMaterialPaths({ requirements }: { requirements: ProductionVersionCalculation["requirements"] }) {
  const { t } = useTranslation("production");
  const prefix = useId();
  const [expanded, setExpanded] = useState("");
  const [limit, setLimit] = useState(100);
  const groups = useMemo(() => {
    const grouped = new Map<string, ProductionContribution[]>();
    for (const row of requirements.contributions) {
      const key = row.item_id + ":" + row.unit_id;
      const rows = grouped.get(key);
      if (rows) rows.push(row); else grouped.set(key, [row]);
    }
    return grouped;
  }, [requirements.contributions]);
  return <div className="min-w-0 break-words"><p>{t("versions.materials")}</p>
    <ul className="space-y-2">{requirements.totals.map(total => {
      const key = total.item_id + ":" + total.unit_id;
      const paths = groups.get(key) ?? [];
      const open = expanded === key;
      const panelId = prefix + key;
      return <li key={key}>
        <span>{total.item_code} · {total.item_name} · {formatProductionFraction(total.numerator, total.denominator)} {total.unit_name}</span>
        {paths.length > 0 && requirements.path_codes && <Button type="button" variant="link" aria-expanded={open} aria-controls={open ? panelId : undefined}
          onClick={() => { setExpanded(open ? "" : key); setLimit(100); }}>{t("versions.materialPaths", { code: total.item_code, count: paths.length })}</Button>}
        {open && <div id={panelId} className="rounded border p-3">
          <ol className="space-y-1">{paths.slice(0, limit).map((path, index) => <li key={index} className="text-sm">
            {path.path.map(id => requirements.path_codes?.[id] ?? t("unknownItem")).join(" → ")} · {formatProductionFraction(path.numerator, path.denominator)} {total.unit_name}
          </li>)}</ol>
          {paths.length > limit && <Button type="button" variant="outline" onClick={() => setLimit(limit + 100)}>
            {t("morePaths", { count: Math.min(100, paths.length - limit) })}</Button>}
        </div>}
      </li>;
    })}</ul>
  </div>;
}
