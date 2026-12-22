import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import MaintenanceTrends from "../MaintenanceTrends";
import type { MaintenanceTrendPoint } from "@/lib/maintenance-trends";

const read = vi.hoisted(() => ({ result: {} as Record<string, unknown>, calls: [] as unknown[] }));
vi.mock("@/hooks/use-maintenance", () => ({
  useMaintenanceRead: (_t: string, action: string, data: unknown) => { read.calls.push([action, data]); return read.result; },
}));

const point = (month: string, over: Partial<MaintenanceTrendPoint> = {}): MaintenanceTrendPoint => ({
  month, from: `${month}-01`, to: `${month}-28`, partial: false, backlog_orders: 0, created_orders: 0, closed_orders: 0,
  preventive_compliance_pct: null, preventive_due: 0, preventive_on_time: 0, preventive_skipped: 0, preventive_hours: 0, corrective_hours: 0,
  failures: 0, mttr_hours: null, mtbf_hours: null, availability_pct: null, availability_equipment_count: 0,
  costs: { labour: 0, parts: 0, services: 0, total: 0, labour_hours_without_rate: 0 }, ...over,
});
beforeEach(() => {
  read.calls = [];
  // jsdom n'a pas ResizeObserver, dont recharts a besoin pour dessiner un graphique.
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
});

it("montre « Aucune donnée » plutôt qu'une ligne à zéro quand la base ne sait pas", () => {
  read.result = { data: { months: 6, today: "2026-12-22", points: [point("2026-11"), point("2026-12", { partial: true })] }, isPending: false };
  render(<MaintenanceTrends tenantId="t" variant="dashboard" />);
  expect(read.calls[0]).toEqual(["read_trends", { months: 6 }]);
  for (const id of ["backlog", "compliance", "availability", "costs"]) {
    expect(screen.getByTestId(`eam-trend-${id}`)).toHaveTextContent("Aucune donnée sur la période.");
  }
  expect(screen.queryByTestId("eam-trend-mttr")).toBeNull();
  expect(screen.getByText(/mois en cours, partiel/)).toBeInTheDocument();
});

it("signale les heures sans taux et donne le tableau, export soumis au droit", () => {
  read.result = { data: { months: 12, today: "2026-12-22", points: [
    point("2026-11", { backlog_orders: 3, availability_pct: 97.5, mttr_hours: 4,
      costs: { labour: 1000, parts: 50, services: 0, total: 1050, labour_hours_without_rate: 2.5 } }),
    point("2026-12")] }, isPending: false };
  render(<MaintenanceTrends tenantId="t" />);
  expect(screen.getByRole("note")).toHaveTextContent("2,5 h saisies sans taux horaire");
  expect(screen.getByTestId("eam-trend-availability")).not.toHaveTextContent("Aucune donnée");
  fireEvent.click(screen.getByText("Voir les données"));
  const table = screen.getByRole("table", { name: "Tendances" });
  expect(table).toHaveTextContent("97,5 %");
  expect(table).toHaveTextContent("non disponible");
  for (const b of screen.getAllByRole("button").filter((x) => /Exporter les tendances|CSV|PDF/.test(x.textContent ?? ""))) expect(b).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Période"), { target: { value: "3" } });
  expect(read.calls.at(-1)).toEqual(["read_trends", { months: 3 }]);
});

it("affiche le refus de la base", () => {
  read.result = { error: new Error("Droit maintenance.reports requis"), isPending: false };
  render(<MaintenanceTrends tenantId="t" />);
  expect(screen.getByRole("alert")).toHaveTextContent("maintenance.reports");
});
