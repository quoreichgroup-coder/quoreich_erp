import { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invalidateForTable } from "@/hooks/use-realtime-invalidation";
import { LIST_DELAY_MS, LIST_JITTER_MS, REPORT_DELAY_MS } from "@/lib/maintenance-refresh";
import { productionRefreshKind } from "@/lib/production-refresh";

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

it("relit les ordres une fois pour des signaux rapprochés, et le tableau de bord au plus chaque minute", () => {
  const client = new QueryClient();
  const spy = vi.spyOn(client, "invalidateQueries").mockResolvedValue();
  invalidateForTable(client, "production_signals"); invalidateForTable(client, "production_signals");
  vi.advanceTimersByTime(LIST_DELAY_MS + LIST_JITTER_MS);
  expect(spy).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(REPORT_DELAY_MS);
  expect(spy).toHaveBeenCalledTimes(2);
});

it("ne relit ni les référentiels ni une fiche technique ouverte", () => {
  const kind = (...key: unknown[]) => productionRefreshKind(["production", "t", ...key]);
  expect(kind("orders", "list", {})).toBe("lists");
  expect(kind("orders", "read", "o1")).toBe("lists");
  expect(kind("orders", "wip", "runs")).toBe("lists");
  expect(kind("list")).toBe("lists");
  expect(kind("routings", "list")).toBe("lists");
  expect(kind("dashboard", "counts")).toBe("reports");
  for (const key of [["orders", "context"], ["routings", "context"], ["settings"], ["context"], ["children", "s", "b", 1]]) expect(kind(...key)).toBeNull();
});
