import { afterEach, expect, it, vi } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import { refreshDowntime } from "@/lib/downtime-refresh";

afterEach(() => vi.useRealTimers());

it("regroupe les changements : listes d'abord, rapport au plus une fois par minute", () => {
  vi.useFakeTimers();
  const client = new QueryClient(), read = vi.spyOn(client, "invalidateQueries").mockResolvedValue();
  for (let i = 0; i < 20; i += 1) refreshDowntime(client);
  vi.advanceTimersByTime(10_000);
  expect(read).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(60_000);
  expect(read).toHaveBeenCalledTimes(2);
  const kept = (call: number, kind: string) => read.mock.calls[call][0]!.predicate!({ queryKey: ["downtime-stops", "t-1", kind] } as never);
  expect([kept(0, "register"), kept(0, "report"), kept(1, "register"), kept(1, "report")]).toEqual([true, false, false, true]);
});
