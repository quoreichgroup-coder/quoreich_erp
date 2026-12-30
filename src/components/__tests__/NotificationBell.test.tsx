import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import "@/i18n";
import { NotificationBell } from "@/components/NotificationBell";

const mutation = () => ({ mutate: vi.fn(), isPending: false });
vi.mock("@/hooks/use-notification-preferences", () => ({ useNotificationPreferences: () => ({ data: undefined }) }));
vi.mock("@/hooks/use-alerts-data", () => ({
  useRealtimeAlerts: () => undefined, useResolveAlert: () => mutation(), useMarkAllAlertsRead: () => mutation(), useResolveAllAlerts: () => mutation(),
  useERPAlerts: () => ({ isLoading: false, isError: false, isFetching: false, refetch: vi.fn(), data: [
    { id: "1", module: "Downtime", severity: "warning", read_at: null, alert_type: "downtime_stop_open", title: "x", message: "x", link: "/downtime/transactions?stop=1", params: { number: "ARR-7", point: "P1", line: "L1", since: "2026-12-28T20:35" } },
    { id: "2", module: "Inventory", severity: "info", read_at: null, alert_type: "stock_low", title: "Stock bas", message: "Filtre", link: null, params: null },
  ] }),
}));

describe("cloche des alertes", () => {
  it("ouvre la page de l'alerte au clavier et ferme la liste", async () => {
    const user = userEvent.setup();
    render(<MemoryRouter><NotificationBell /><Routes><Route path="/" element={null} /><Route path="/downtime/transactions" element={<p>Écran des arrêts</p>} /></Routes></MemoryRouter>);
    await user.click(screen.getByTestId("notification-bell"));
    expect(screen.getByText("Arrêt toujours ouvert : ARR-7")).toBeInTheDocument();
    expect(screen.getByText("Stock bas")).toBeInTheDocument();
    const links = screen.getAllByRole("menuitem");
    expect(links).toHaveLength(1);
    links[0].focus();
    await user.keyboard("{Enter}");
    expect(await screen.findByText("Écran des arrêts")).toBeInTheDocument();
    expect(screen.queryByText("Stock bas")).not.toBeInTheDocument();
  });
});
