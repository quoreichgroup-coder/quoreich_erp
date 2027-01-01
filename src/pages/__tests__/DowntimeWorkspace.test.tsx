import type { ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import DowntimeWorkspace, { type DowntimeView } from "../DowntimeWorkspace";

const rpc = vi.hoisted(() => vi.fn());
const access = vi.hoisted(() => ({ permissions: [] as string[] }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: (...args: unknown[]) => ({ retry: () => rpc(...args) }) } }));
vi.mock("@/components/PageShell", () => ({ PageShell: ({ children }: { children: ReactNode }) => <main>{children}</main> }));
vi.mock("@/hooks/use-tenant", () => ({ useTenantId: () => ({ data: "t-1" }) }));
vi.mock("@/hooks/use-my-access", () => ({ useMyAccess: () => ({ data: { roles: [], permissions: access.permissions } }) }));
const settings = { minor_stop_minutes: 10, include_minor_stops: false, line_rule: "all_bottlenecks", late_entry_hours: null, reason_required: false, oee_enabled: false, notice_rules: { high: "auto", medium: "propose", low: "none", none: "propose" }, notice_delay_minutes: 10, notice_link_hours: 24, notice_gap_minutes: 15, cancel_own_only: true, check_grace_minutes: 15, exclude_scheduled: true, version: 3 };
const show = (view: DowntimeView, url = "/downtime") => render(<QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={[url]}><DowntimeWorkspace view={view} /></MemoryRouter></QueryClientProvider>);

beforeEach(() => {
  access.permissions = ["downtime.read", "downtime.settings"];
  rpc.mockReset();
  rpc.mockImplementation(async (fn: string) => ({ error: null, data: fn === "downtime_master"
    ? { tenant_id: "t-1", settings, sites: [], work_centers: [], calendars: [], lines: [], points: [], reasons: [], shifts: [] }
    : { tenant_id: "t-1", total: 0, open: 0, to_qualify: 0, limit: 25, offset: 0, stops: [], points: [] } }));
});

it.each(["control", "transactions", "master-data", "settings", "shifts"] as const)("n'appelle ni ne montre plus le pilote : %s", async (view) => {
  const { container } = show(view);
  await waitFor(() => expect(rpc).toHaveBeenCalled());
  expect(rpc.mock.calls.map(([fn]) => fn)).not.toContain("downtime_pilot");
  expect(container).not.toHaveTextContent(/SYN|pilote|Downtime/);
});

it("dit quel droit manque au lieu d'une page vide", () => {
  access.permissions = [];
  show("overview");
  expect(screen.getByRole("alert")).toHaveTextContent("droit de consulter les arrêts");
  expect(rpc).not.toHaveBeenCalled();
});

it("range les règles en onglets et garde la règle de ligne, qui n'est plus montrée", async () => {
  show("settings", "/downtime/settings?tab=entry");
  expect(await screen.findByLabelText("Saisie tardive refusée après (heures)")).toBeInTheDocument();
  expect(screen.queryByText(/La ligne est arrêtée quand/)).toBeNull();
  screen.getByRole("button", { name: "Enregistrer" }).click();
  await waitFor(() => expect(rpc).toHaveBeenCalledWith("downtime_master", expect.objectContaining({ _action: "save_settings", _data: expect.objectContaining({ line_rule: "all_bottlenecks", version: 3 }) })));
});
