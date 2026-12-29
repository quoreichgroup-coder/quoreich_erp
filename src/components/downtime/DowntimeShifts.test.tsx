import { beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { DowntimeShifts } from "./DowntimeShifts";

// Panneau et fenêtres : le calcul des rôles accessibles est lent sur une machine chargée.
vi.setConfig({ testTimeout: 15_000 });
const request = vi.hoisted(() => vi.fn());
vi.mock("@/api/downtime", () => ({ downtimeShiftRequest: request, downtimeStopRequest: vi.fn() }));
vi.mock("@/hooks/use-downtime-master", () => ({ useDowntimeMaster: () => ({ isPending: false, isError: false, data: { lines: [{ id: "l1", code: "L1", name: "Ligne" }], reasons: [], shifts: [{ active: true }] } }) }));
const ask = vi.hoisted(() => vi.fn(async () => true));
vi.mock("@/lib/app-dialogs", async (original) => ({ ...(await original<object>()), appConfirm: ask }));
vi.mock("@/components/DocumentDetail", () => ({ DocumentPrintButtons: () => null }));

const key = { line_id: "l1", day: "2026-03-02", shift_id: "q1" };
const totals = { availability: null, availability_low: 82, availability_high: 91, required: 660, unknown: 60, retained: 60 };
const sheet: Record<string, unknown> = { line_code: "L1", line_name: "Ligne", site_code: "S1", shift_code: "J", shift_name: "Jour", day: key.day, from: "2026-03-02T06:00", until: "2026-03-02T18:00", ended: true, breaks: [], totals, points: [], stops: [], stops_total: 0, stopped: 120, to_qualify: 0, seen: "vu-1" };
let record: Record<string, unknown> | null, blockers: string[], same: boolean, refuse: Error | undefined;
beforeEach(() => {
  record = null; blockers = []; same = false; refuse = undefined;
  request.mockReset();
  request.mockImplementation(async (_tenant: string, action: string) => {
    if (action === "list") return { total: 1, counts: { OPEN: 1, SUBMITTED: 0, APPROVED: 0, RETURNED: 0 }, shifts: [{ ...key, status: "OPEN", acknowledged: false, ended: true, unknown: 60, stops: 2, to_qualify: 1, open: 0, line_code: "L1", line_name: "Ligne", shift_code: "J", shift_name: "Jour" }] };
    if (action === "detail") return { ...key, sheet, record, blockers, same_submitter: same, shown_revision: null, revisions: [], history: [] };
    if (refuse) throw refuse;
    return {};
  });
});
const open = async (rights: object = {}) => {
  render(<QueryClientProvider client={new QueryClient()}><MemoryRouter>
    <DowntimeShifts tenant="t-1" rights={{ observe: true, declare: true, correct: false, notify: false, approve: false, reopen: false, publish: false, export: true, ...rights }} /></MemoryRouter></QueryClientProvider>);
  const row = await screen.findByRole("row", { name: /À soumettre/ });
  expect(row).toHaveTextContent("À qualifier : 1 · Sans preuve : 1 h 00");
  fireEvent.click(within(row).getByRole("button", { name: /ouvrir le quart/ }));
  await screen.findByTestId("dt-quart-availability");
};
const sent = (action: string) => request.mock.calls.find((call) => call[1] === action)?.[2];

it("soumet le quart avec ses consignes", async () => {
  await open();
  expect(screen.getByTestId("dt-quart-availability")).toHaveTextContent("entre 82 % et 91 %");
  fireEvent.change(screen.getByLabelText("Consignes pour l'équipe suivante"), { target: { value: "Surveiller P1" } });
  fireEvent.click(screen.getByRole("button", { name: "Soumettre le quart" }));
  await waitFor(() => expect(sent("submit")).toMatchObject({ ...key, version: 0, notes: "Surveiller P1" }));
  expect(screen.queryByRole("button", { name: "Approuver" })).toBeNull();
});

it("montre la mesure de la ligne quand le relevé en porte une", async () => {
  await open();
  expect(screen.queryByTestId("dt-quart-line")).toBeNull();
  sheet.line = { ...totals, availability: 80, undesignated: 0, bottlenecks: ["P1"] };
  cleanup();
  await open();
  expect(screen.getByTestId("dt-quart-line")).toHaveTextContent("80 %Goulots : P1");
  delete sheet.line;
});

it("approuve exactement ce qui est affiché", async () => {
  record = { status: "SUBMITTED", version: 3, notes: "Consignes", acknowledged_at: null };
  await open({ approve: true });
  fireEvent.click(screen.getByRole("button", { name: "Approuver" }));
  await waitFor(() => expect(sent("approve")).toMatchObject({ ...key, version: 3, seen: "vu-1" }));
});

it("renvoie avec un motif et garde la fenêtre ouverte après un refus", async () => {
  record = { status: "SUBMITTED", version: 3, notes: null, acknowledged_at: null };
  await open({ approve: true });
  fireEvent.click(screen.getByRole("button", { name: "Renvoyer" }));
  refuse = new Error("Ce quart a été modifié");
  fireEvent.change(await screen.findByLabelText("Motif"), { target: { value: "Motif faux" } });
  fireEvent.click(screen.getByRole("button", { name: "Renvoyer" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Ce quart a été modifié");
  expect(sent("return")).toMatchObject({ reason: "Motif faux" });
});

it("dit ce qui empêche l'approbation", async () => {
  record = { status: "SUBMITTED", version: 3, notes: null, acknowledged_at: null }; blockers = ["same_person"]; same = true;
  await open({ approve: true });
  expect(await screen.findByText(/une autre personne doit l'approuver/)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Approuver" })).toBeDisabled();
  expect(screen.queryByRole("button", { name: "Accuser réception" })).toBeNull();
});

it("soumet la sélection avec la version relue, sans toucher aux consignes", async () => {
  record = { status: "RETURNED", version: 5, notes: "À garder", acknowledged_at: null };
  render(<QueryClientProvider client={new QueryClient()}><MemoryRouter>
    <DowntimeShifts tenant="t-1" rights={{ observe: true, declare: true, correct: false, notify: false, approve: false, reopen: false, publish: false, export: false }} /></MemoryRouter></QueryClientProvider>);
  fireEvent.click(await screen.findByRole("checkbox", { name: "Sélectionner la page" }));
  fireEvent.click(screen.getByRole("button", { name: "Soumettre le quart (1)" }));
  await waitFor(() => expect(sent("submit")).toEqual({ ...key, version: 5 }));
  expect(ask).toHaveBeenCalledWith("Soumettre 1 quart ?");
  expect(screen.queryByRole("button", { name: "Excel" })).toBeNull();
});
