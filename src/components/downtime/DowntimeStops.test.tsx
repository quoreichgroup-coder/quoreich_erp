import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { DowntimePart, DowntimeStop } from "@/lib/downtime-stops";
import { DowntimeStops } from "./DowntimeStops";

const request = vi.hoisted(() => vi.fn());
const exported = vi.hoisted(() => vi.fn());
vi.mock("@/api/downtime", () => ({ downtimeStopRequest: request }));
vi.mock("@/lib/table-export", async (original) => ({ ...(await original<object>()), exportTable: exported }));
vi.mock("@/components/Attachments", () => ({ Attachments: ({ docId }: { docId: string }) => <p>pièces de {docId}</p> }));
vi.mock("@/hooks/use-downtime-master", () => ({ useDowntimeMaster: () => ({ data: { reasons: [
  { id: "m1", code: "M1", name: "Panne", level: 3, active: true, point_ids: [] },
  { id: "m2", code: "M2", name: "Boulets", level: 3, active: true, point_ids: ["p2"] },
  { id: "m3", code: "M3", name: "Ancien", level: 3, active: false, point_ids: [] },
] } }) }));

const part = (over: Partial<DowntimePart> = {}): DowntimePart => ({ from: "2026-03-02T08:00", until: null, minutes: 240, reason_id: null, reason_code: null, reason_name: null, time_element: "unscheduled", note: null, ...over });
const stop = (over: Partial<DowntimeStop> = {}): DowntimeStop => ({
  id: "s1", number: "ARR-2026-00001", status: "OPEN", version: 4, point_id: "p1", point_code: "P1", point_name: "Concasseur", line_code: "L1", timezone: "UTC", equipment_code: "EQ-1",
  started: "2026-03-02T08:00", ended: null, minutes: 240, observation: null, cancel_reason: null, notice_number: null, notice_status: null, segments: [part()], ...over,
});
const points = [
  { id: "p1", code: "P1", name: "Concasseur", line_code: "L1", timezone: "Asia/Tokyo", equipment_code: "EQ-1", state: "UNKNOWN", state_since: null, open_stop: null },
  { id: "p2", code: "P2", name: "Broyeur", line_code: "L1", timezone: "UTC", equipment_code: null, state: "STOPPED", state_since: "2026-03-02T08:00", open_stop: "ARR-2026-00001" },
];
let stops: DowntimeStop[];
let refusal: Error | undefined;
type Data = Record<string, unknown> & { limit: number; offset: number };
const sent = (action: string) => request.mock.calls.filter(([, name]) => name === action).map(([, , data]) => data as Data);
const show = (view: "control" | "transactions" = "transactions", canWrite = true) => render(<QueryClientProvider client={new QueryClient()}>
  <DowntimeStops tenant="t-1" view={view} canDeclare={canWrite} canObserve={canWrite} /></QueryClientProvider>);
beforeEach(() => {
  stops = [stop()];
  refusal = undefined;
  exported.mockReset();
  request.mockReset();
  request.mockImplementation(async (_tenant: string, action: string, data: Data) => {
    if (action === "snapshot") return { tenant_id: "t-1", total: stops.length, open: 1, to_qualify: 1, limit: data.limit, offset: data.offset, stops: stops.slice(data.offset, data.offset + data.limit), points };
    if (action === "detail") return { tenant_id: "t-1", stop: stops[0], off_shift_minutes: 60, history: [{ version: 1, action: "declare", actor: "Awa", at: "2026-03-02T08:05" }],
      shifts: [{ code: "JOUR", name: "Jour", day: "2026-03-02", from: "2026-03-02T09:00", until: "2026-03-02T12:00", minutes: 180 }] };
    if (action === "search_notices") return { notices: [{ number: "AVM-1", title: "Bruit", status: "new" }] };
    if (refusal) throw refusal;
    return { tenant_id: "t-1", stop: stops[0] };
  });
});

describe("Arrêts réels", () => {
  it("renvoie la même clé après un refus, pour ne jamais créer deux arrêts", async () => {
    refusal = new Error("L'arrêt ARR-2026-00009 couvre déjà cette période");
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Déclarer un arrêt" }));
    const dialog = within(screen.getByRole("dialog"));
    fireEvent.change(dialog.getByLabelText("Point d'arrêt"), { target: { value: "p1" } });
    // Heure proposée : celle du site, pas celle du navigateur.
    expect((dialog.getByLabelText("Début de l'arrêt") as HTMLInputElement).value.slice(0, 13))
      .toBe(new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 13));
    expect(within(dialog.getByLabelText("Motif")).getAllByRole("option").map((option) => option.textContent)).toEqual(["À qualifier", "M1 · Panne"]);
    fireEvent.click(dialog.getByRole("button", { name: "Enregistrer" }));
    expect(await dialog.findByRole("alert")).toHaveTextContent("couvre déjà cette période");
    refusal = undefined;
    fireEvent.click(dialog.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const [first, second] = sent("declare");
    expect(first.request_key).toBeTruthy();
    expect(second.request_key).toBe(first.request_key);
  });

  it("fractionne sans laisser saisir la fin de la dernière part", async () => {
    stops = [stop({ status: "CLOSED", ended: "2026-03-02T12:00", segments: [part({ until: "2026-03-02T12:00", reason_id: "m3", reason_code: "M3", reason_name: "Ancien" })] })];
    show();
    fireEvent.click(await screen.findByRole("button", { name: "ARR-2026-00001" }));
    const dialog = within(await screen.findByRole("dialog"));
    // Le motif devenu inactif reste choisi sur l'arrêt qui le porte.
    expect(await dialog.findByLabelText("Motif 1")).toHaveValue("m3");
    expect(dialog.queryByLabelText("Fin de la part 1")).toBeNull();
    fireEvent.click(dialog.getByRole("button", { name: "Fractionner" }));
    fireEvent.change(dialog.getByLabelText("Fin de la part 1"), { target: { value: "2026-03-02T10:00" } });
    fireEvent.change(dialog.getByLabelText("Motif 2"), { target: { value: "m1" } });
    expect(dialog.queryByLabelText("Fin de la part 2")).toBeNull();
    fireEvent.click(dialog.getByRole("button", { name: "Enregistrer les motifs" }));
    await waitFor(() => expect(sent("qualify")).toHaveLength(1));
    expect(sent("qualify")[0]).toMatchObject({ stop_id: "s1", version: 4,
      segments: [{ until: "2026-03-02T10:00", reason_id: "m3", note: "" }, { reason_id: "m1", note: "" }] });
    expect(dialog.getByText(/JOUR/)).toHaveTextContent("3 h 00");
    expect(dialog.getByText(/Hors quart/)).toHaveTextContent("1 h 00");
  });

  it("lie un avis existant et montre le motif d'un refus dans la fiche", async () => {
    show();
    fireEvent.click(await screen.findByRole("button", { name: "ARR-2026-00001" }));
    const dialog = within(await screen.findByRole("dialog"));
    fireEvent.change(await dialog.findByLabelText("Avis de cet équipement"), { target: { value: "AVM-1" } });
    fireEvent.click(dialog.getByRole("button", { name: "Lier l'avis" }));
    await waitFor(() => expect(sent("link_notice")[0]).toMatchObject({ notice_number: "AVM-1", version: 4 }));
    refusal = new Error("Cet arrêt a été modifié par une autre personne : rechargez la page.");
    await waitFor(() => expect(dialog.getByRole("button", { name: "Enregistrer la reprise" })).toBeEnabled());
    fireEvent.click(dialog.getByRole("button", { name: "Enregistrer la reprise" }));
    expect(await dialog.findByRole("alert")).toHaveTextContent("modifié par une autre personne");
  });

  it("exporte toutes les pages, une ligne par part", async () => {
    stops = Array.from({ length: 130 }, (_, i) => stop({ id: `s${i}`, number: `ARR-${i}` }));
    stops[129].segments = [part({ until: "2026-03-02T09:00", minutes: 60 }), part({ from: "2026-03-02T09:00", minutes: 180 })];
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Excel" }));
    await waitFor(() => expect(exported).toHaveBeenCalled());
    const [format, rows] = exported.mock.calls[0];
    expect(format).toBe("xlsx");
    expect(rows).toHaveLength(131);
    expect(rows.reduce((sum: number, row: { minutes: number }) => sum + row.minutes, 0)).toBe(130 * 240);
  });

  it("n'annonce jamais en marche un point que personne n'a constaté", async () => {
    show("control");
    expect(await screen.findByTestId("dt-state-P1")).toHaveTextContent("Aucune marche constatée");
    expect(within(screen.getByTestId("dt-state-P2")).queryByRole("button")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Constater la marche de P1" }));
    await waitFor(() => expect(sent("confirm_running")[0]).toEqual({ point_id: "p1" }));
  });

  it("n'offre aucune écriture sans le droit de déclarer", async () => {
    show("transactions", false);
    fireEvent.click(await screen.findByRole("button", { name: "ARR-2026-00001" }));
    const dialog = within(await screen.findByRole("dialog"));
    expect(await dialog.findByText("Aucun avis lié.")).toBeInTheDocument();
    expect(dialog.queryByRole("button", { name: /Enregistrer|Créer|Annuler|Fractionner/ })).toBeNull();
    expect(sent("search_notices")).toHaveLength(0);
  });
});
