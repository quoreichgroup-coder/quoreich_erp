import { describe, expect, it, vi } from "vitest";

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
import { latestRatesFirst, type ExchangeRate } from "@/hooks/use-exchange-rates";

const rate = (id: string, currency: string, rate_date: string, extra: Partial<ExchangeRate> = {}): ExchangeRate =>
  ({ id, tenant_id: null, base_currency: "XOF", currency, rate_date, rate: 1, source: "BCEAO", created_at: "", reference_kind: "published", ...extra });

describe("latestRatesFirst", () => {
  it("montre d'abord le dernier cours de chaque devise et la parité, puis l'historique", () => {
    const rows = latestRatesFirst([
      rate("aed2", "AED", "2026-12-31"), rate("aed1", "AED", "2026-12-30"),
      rate("eurS", "EUR", "2026-12-31", { tenant_id: "t" }), rate("eurP", "EUR", "1999-01-01", { reference_kind: "parity" }),
      rate("usdB", "USD", "2026-12-31"), rate("usdS", "USD", "2026-12-31", { tenant_id: "t" }), rate("usd0", "USD", "2026-12-29"),
    ]);
    expect(rows.map((r) => r.id)).toEqual(["aed2", "eurS", "eurP", "usdS", "usdB", "aed1", "usd0"]);
  });
});
