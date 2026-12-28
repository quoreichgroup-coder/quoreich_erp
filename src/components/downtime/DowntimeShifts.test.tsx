import { beforeEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { DowntimeShifts } from "./DowntimeShifts";

const request = vi.hoisted(() => vi.fn());
vi.mock("@/api/downtime", () => ({ downtimeReportRequest: request, downtimeStopRequest: request }));
const shift = { site_id: "z1", line_id: null, calendar_id: null, breaks: [], valid_from: "2026-01-01", valid_to: null, active: true, version: 1 };
vi.mock("@/hooks/use-downtime-master", () => ({ useDowntimeMaster: () => ({ isPending: false, isError: false, data: {
  sites: [{ id: "z1", code: "S1", name: "Usine", timezone: "UTC", active: true }], lines: [{ id: "l1", code: "L1", name: "Ligne", site_id: "z1" }], reasons: [],
  shifts: [{ ...shift, id: "q1", code: "J", name: "Jour", start_time: "06:00", end_time: "18:00" }, { ...shift, id: "q2", code: "N", name: "Nuit", start_time: "18:00", end_time: "06:00" }],
} }) }));
const row = (number: string, started: string, ended: string | null) => ({ id: number, number, status: ended ? "CLOSED" : "OPEN", point_code: "P1", line_code: "L1", started, ended, minutes: 60 });

beforeEach(() => {
  request.mockReset();
  request.mockImplementation(async (_tenant: string, action: string) => action === "summary"
    ? { totals: { availability: null, availability_low: 82, availability_high: 91, required: 660, unknown: 60 } }
    : { total: 2, minutes: 120, stops: [row("ARR-1", "2026-03-02T17:00", "2026-03-02T19:00"), row("ARR-2", "2026-03-03T05:00", null)] });
});

it("montre la relève d'un quart réel, avec les arrêts qui le débordent", async () => {
  render(<QueryClientProvider client={new QueryClient()}><MemoryRouter>
    <DowntimeShifts tenant="t-1" rights={{ observe: true, declare: true, correct: false, notify: false }} /></MemoryRouter></QueryClientProvider>);
  fireEvent.change(await screen.findByLabelText("Jour de production"), { target: { value: "2026-03-02" } });
  fireEvent.change(screen.getByLabelText("Quart"), { target: { value: "q2" } });
  await waitFor(() => expect(request).toHaveBeenLastCalledWith("t-1", "contributions", { from: "2026-03-02", to: "2026-03-02", site_id: "", line_id: "", point_id: "", shift_id: "q2" }));
  expect(await screen.findByTestId("dt-quart-availability")).toHaveTextContent("entre 82 % et 91 %");
  expect(screen.getByTestId("dt-quart-stopped")).toHaveTextContent("2 h 00");
  const rows = within(screen.getByRole("table", { name: "Arrêts du quart" })).getAllByRole("row");
  expect(rows[1]).toHaveTextContent("Clos · commencé avant");
  expect(rows[1]).not.toHaveTextContent("continue après");
  expect(rows[2]).toHaveTextContent("Ouvert · continue après");
});
