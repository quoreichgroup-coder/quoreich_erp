import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import "@/i18n";
import { DowntimeOeeControl } from "@/components/downtime/DowntimeOeeControl";
import type { DowntimeOeeIssue } from "@/lib/downtime-report";

const request = vi.hoisted(() => vi.fn());
vi.mock("@/api/downtime", () => ({ downtimeReportRequest: request }));

const issue = (over: Partial<DowntimeOeeIssue>): DowntimeOeeIssue => ({ kind: "off_shift", point_id: "p1", point_code: "P1", line_code: "L1", count: null, minutes: null, confirmation_id: null, started: null, ended: null, ...over });
const oee = { basis: "lines", totals: { status: "without_times", performance: null, quality: null, oee: null, required: 480, net: 420, planned: 0, good: 0, without_times: 1, no_rate: 0, computable: 0, parts: 1 }, points: [], lines: [], days: [], issues_total: 4,
  issues: [issue({ kind: "without_times", count: 1 }), issue({ kind: "no_rate", confirmation_id: "c1", started: "2026-03-02T08:00", ended: "2026-03-02T09:00", order_id: "o1", order_number: "OF-2026-00012" }),
    issue({ kind: "off_shift", confirmation_id: "c2", minutes: 90, started: "2026-03-02T18:00", ended: "2026-03-02T19:30" }), issue({ kind: "shared" })] };
const show = () => render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><DowntimeOeeControl tenant="t-1" /></MemoryRouter></QueryClientProvider>);
beforeEach(() => request.mockReset());

it("dit ce qui manque au TRS et mène à ce qu'il faut corriger", async () => {
  request.mockResolvedValue({ tenant_id: "t-1", oee });
  show();
  expect(await screen.findByTestId("dt-oee-summary")).toHaveTextContent("TRS : Non calculable · Incomplet : 1 confirmation sans heures.");
  const rows = within(screen.getByRole("table", { name: "TRS" })).getAllByRole("row").slice(1);
  expect(rows.map((row) => within(row).getByRole("link").getAttribute("href"))).toEqual([
    "/production/transactions?tab=orders", "/production/transactions?tab=orders&order=o1", "/downtime/master-data?tab=shifts", "/downtime/master-data?tab=points"]);
  expect(rows[1]).toHaveTextContent("OF-2026-00012");
  // Sans droit de lecture Production, l'ordre n'est pas nommé.
  expect(rows[2]).toHaveTextContent("1 h 30 de travail hors quart, non comptées");
});

it("le dit quand Production est inactive", async () => {
  request.mockResolvedValue({ tenant_id: "t-1" });
  show();
  expect(await screen.findByRole("note")).toHaveTextContent("Production est inactif");
});
