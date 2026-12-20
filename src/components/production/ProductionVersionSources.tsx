import { useTranslation } from "react-i18next";
import { formatDate, formatDecimalText } from "@/lib/locale-format";
import type { ProductionVersion } from "@/lib/production";

/** Read the captured source documents alongside their current approved headers. */
export function ProductionVersionSources({ version }: { version: ProductionVersion }) {
  const { t } = useTranslation("production");
  const { bom, routing } = version.source_snapshot;
  return <details className="min-w-0 rounded border p-3">
    <summary className="cursor-pointer font-medium">{t("sourceReview.details")}</summary>
    <div className="mt-3 space-y-3">
      {([{ label: t("versions.bom"), saved: bom, current: version.bom },
        { label: t("versions.routing"), saved: routing, current: version.routing }] as const).map(({ label, saved, current }) =>
        <section key={saved.id} className="space-y-1 text-sm">
          <h3 className="font-medium">{label} · {saved.code} · {t("revision", { number: saved.revision })}</h3>
          <p>{t("sourceReview.captured", { version: saved.row_version, base: formatDecimalText(saved.base_quantity),
            unit: routing.unit_name, from: formatDate(saved.valid_from), until: saved.valid_until ? formatDate(saved.valid_until) : t("indefinite") })}</p>
          {(saved.row_version !== current.row_version || saved.valid_from !== current.valid_from || saved.valid_until !== current.valid_until) &&
            <p>{t("sourceReview.current", { version: current.row_version, from: formatDate(current.valid_from),
              until: current.valid_until ? formatDate(current.valid_until) : t("indefinite") })}</p>}
        </section>)}
      <ol className="space-y-2">{routing.operations.map(op => <li key={op.position} className="rounded border p-2 text-sm">
        <p className="font-medium">{op.position} · {op.name}</p>
        <p>{op.resource_snapshot.code} · {op.resource_snapshot.name}</p>
        <p>{t("sourceReview.minutes", { setup: formatDecimalText(op.setup_minutes), run: formatDecimalText(op.run_minutes),
          base: formatDecimalText(routing.base_quantity), unit: routing.unit_name })}</p>
      </li>)}</ol>
    </div>
  </details>;
}
