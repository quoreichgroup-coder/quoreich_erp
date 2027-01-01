import { beforeAll, describe, expect, it } from "vitest";
import { effectiveTariffs } from "@/components/PurchasingReferenceSettings";
import { i18n } from "@/i18n";
import { onTimeThresholds, supplierPaymentPerformance } from "@/lib/ap-supplier-performance";
import { countryName, countryOptions } from "@/lib/countries";

beforeAll(async () => { await i18n.changeLanguage("fr"); });

describe("réglages des achats sans code en dur", () => {
  it("un taux de la société remplace la référence du même pays, code et catégorie", () => {
    const row = (id: string, tenant: string | null, code: string, category: number | null) => ({ id, tenant_id: tenant, country: "BF", code, tec_category: category, rate: 1 });
    const rows = [row("r1", null, "RS", null), row("r2", null, "DD", 20), row("r3", null, "DD", 5), row("p1", "t", "RS", null), row("p2", "t", "DD", 20)] as never[];
    expect(effectiveTariffs(rows).map((r) => r.id).sort()).toEqual(["p1", "p2", "r3"]);
  });
  it("les pays ont un nom, la zone CFA vient en tête, une valeur ancienne reste visible", () => {
    expect(countryName("BF")).toBe("Burkina Faso"); expect(countryName(null)).toBe("—");
    const { first, others } = countryOptions("XX");
    expect(first[0].code).toBe("BF"); expect(others.map((o) => o.code)).toContain("XX"); expect(others.map((o) => o.code)).not.toContain("BF");
  });
  it("les seuils de paiement à temps viennent de la société, sinon 90 et 70", () => {
    expect(onTimeThresholds(null)).toEqual({ good: 90, alert: 70 });
    expect(onTimeThresholds({ on_time_good_pct: 60, on_time_alert_pct: 0 })).toEqual({ good: 60, alert: 0 });
    expect(supplierPaymentPerformance([], onTimeThresholds(null))).toEqual([]);
  });
});
