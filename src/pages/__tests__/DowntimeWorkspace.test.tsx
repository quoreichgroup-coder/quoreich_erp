import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import DowntimeWorkspace, { type DowntimeView } from "../DowntimeWorkspace";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: (...args: unknown[]) => ({ retry: () => rpc(...args) }) } }));
vi.mock("@/components/PageShell", () => ({ PageShell: ({ children }: { children: ReactNode }) => <main>{children}</main> }));
vi.mock("@/hooks/use-tenant", () => ({ useTenantId: () => ({ data: "t-1" }) }));
vi.mock("@/hooks/use-my-access", () => ({ useMyAccess: () => ({ data: { roles: [], permissions: ["downtime.read", "downtime.declare", "downtime.observe"] } }) }));

const point = { point_ref: "SYN-P1", company_ref: "SYN-01", site_ref: "SYN-A", line_ref: "SYN-L1", label: "Point de concassage", state: "STOPPED", observed_at: null, observation: null };
const event = (i: number, over: Record<string, unknown> = {}) => ({ id: `e${i}`, event_no: `DT-${i}`, point_ref: "SYN-P1", event_state: "STOPPED", started_at: "2026-12-01T10:00:00Z", ended_at: null, planned: false, reason_code: null, observation: null, evidence_ref: null, status: "OPEN", version: 1, source_system: "MANUAL_SYNTHETIC", ...over });
type Call = { _action: string; _data: { limit: number; offset: number } & Record<string, unknown> };
let events: ReturnType<typeof event>[];
let refusal: { message: string; code: string } | null;
const snapshot = (d: Call["_data"]) => ({ tenant_id: "t-1", points: [point], events: events.slice(d.offset, d.offset + d.limit), matching_events: events.length, limit: d.limit, offset: d.offset, provisional: true,
  summary: { total_events: events.length, open_events: 1, closed_stop_seconds: 0, planned_events: 0, unplanned_events: 1, unknown_points: 0 } });
const show = (view: DowntimeView) => render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><DowntimeWorkspace view={view} /></MemoryRouter></QueryClientProvider>);
const resumptions = () => rpc.mock.calls.map(([, a]) => a as Call).filter((a) => a._action === "confirm_resumption");
beforeEach(() => {
  events = [event(1)]; refusal = null; rpc.mockReset();
  rpc.mockImplementation(async (fn: string, a: Call) =>
    fn === "downtime_stop" ? { data: { tenant_id: "t-1", total: 0, open: 0, to_qualify: 0, limit: 25, offset: 0, stops: [], points: [] }, error: null }
      : fn === "downtime_master" ? { data: { tenant_id: "t-1", reasons: [] }, error: null }
      : a._action === "snapshot" ? { data: snapshot(a._data), error: null } : refusal ? { data: null, error: refusal } : { data: { tenant_id: "t-1" }, error: null });
});

describe("Downtime", () => {
  it("demande l'heure réelle de reprise au lieu de prendre celle du clic", async () => {
    show("transactions");
    fireEvent.click(await screen.findByRole("button", { name: "Confirmer la reprise" }));
    expect(resumptions()).toHaveLength(0);
    fireEvent.change(screen.getByLabelText("Heure de reprise"), { target: { value: "2026-12-01T10:30" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirmer la reprise" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(resumptions()[0]._data).toMatchObject({ event_id: "e1", version: 1, ended_at: new Date("2026-12-01T10:30").toISOString() });
  });

  it("montre le motif de refus rendu par la base", async () => {
    refusal = { message: "L’heure de reprise précède le début de l’arrêt", code: "22023" };
    show("transactions");
    fireEvent.click(await screen.findByRole("button", { name: "Confirmer la reprise" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirmer la reprise" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("précède le début de l’arrêt");
  });

  it("totalise toutes les pages d'un quart, arrêts seuls", async () => {
    const at = (time: string) => new Date(`2026-12-01T${time}`).toISOString();
    events = [...Array.from({ length: 130 }, (_, i) => event(i, { started_at: at("07:00"), ended_at: at("07:01"), status: "CLOSED" })),
      event(999, { event_state: "DEGRADED", started_at: at("08:00"), ended_at: at("09:00"), status: "CLOSED" })];
    show("shifts");
    fireEvent.change(await screen.findByLabelText("Date du quart"), { target: { value: "2026-12-01" } });
    fireEvent.change(screen.getByLabelText("Quart"), { target: { value: "Q1" } });
    expect(await screen.findByText(/sur ce quart: 131 · .*: 130$/)).toBeVisible();
  });
});
