import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import { invalidateForTable } from "@/hooks/use-realtime-invalidation";
import { LIST_DELAY_MS, LIST_JITTER_MS, REPORT_DELAY_MS } from "@/lib/maintenance-refresh";

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

const stale = (client: QueryClient, name: string) => client.getQueryState(["maintenance", "t-1", name])?.isInvalidated;

test("cinquante écritures rapprochées ne donnent qu'une relecture des listes, le référentiel n'est pas relu", () => {
  const client = new QueryClient();
  for (const name of ["orders", "setup", "read_kpis"]) client.setQueryData(["maintenance", "t-1", name], {});
  const spy = vi.spyOn(client, "invalidateQueries");
  for (let i = 0; i < 50; i++) invalidateForTable(client, "eam_work_orders");
  expect(spy).not.toHaveBeenCalled();
  vi.advanceTimersByTime(LIST_DELAY_MS + LIST_JITTER_MS);
  expect(spy).toHaveBeenCalledTimes(1);
  expect([stale(client, "orders"), stale(client, "setup"), stale(client, "read_kpis")]).toEqual([true, false, false]);
  vi.advanceTimersByTime(REPORT_DELAY_MS);
  expect([stale(client, "setup"), stale(client, "read_kpis")]).toEqual([false, true]);
});

test("une écriture après la relecture en programme une nouvelle ; les autres modules restent immédiats", () => {
  const client = new QueryClient();
  const spy = vi.spyOn(client, "invalidateQueries");
  invalidateForTable(client, "eam_notifications");
  vi.advanceTimersByTime(LIST_DELAY_MS + LIST_JITTER_MS);
  invalidateForTable(client, "eam_notifications");
  vi.advanceTimersByTime(LIST_DELAY_MS + LIST_JITTER_MS);
  expect(spy).toHaveBeenCalledTimes(2);
  invalidateForTable(client, "quotations");
  expect(spy.mock.calls.at(-1)?.[0]).toEqual({ queryKey: ["sales-kpis"] });
});
