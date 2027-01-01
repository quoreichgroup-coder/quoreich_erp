import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import type { DowntimePart, DowntimePlan, DowntimePlans, DowntimeStop } from "@/lib/downtime-stops";
import { DowntimeControl } from "./DowntimeControl";
import { DowntimeStops } from "./DowntimeStops";

// Panneau et fenêtres : le calcul des rôles accessibles est lent sur une machine chargée.
vi.setConfig({ testTimeout: 15_000 });

const request = vi.hoisted(() => vi.fn());
const exported = vi.hoisted(() => vi.fn());
vi.mock("@/api/downtime", () => ({ downtimeStopRequest: request, downtimeShiftRequest: request }));
vi.mock("@/lib/table-export", async (original) => ({ ...(await original<object>()), exportTable: exported }));
vi.mock("@/components/Attachments", () => ({ Attachments: ({ docId }: { docId: string }) => <p>pièces de {docId}</p> }));
vi.mock("@/hooks/use-downtime-master", () => ({ useDowntimeMaster: () => ({ data: { settings: { notice_rules: { high: "auto", medium: "propose", low: "none", none: "propose" }, notice_delay_minutes: 10, notice_link_hours: 24, notice_gap_minutes: 15, cancel_own_only: true }, reasons: [
  { id: "m1", code: "M1", name: "Panne", level: 3, active: true, breakdown: true, time_element: "unscheduled", point_ids: [] },
  { id: "m2", code: "M2", name: "Boulets", level: 3, active: true, point_ids: ["p2"] },
  { id: "m3", code: "M3", name: "Ancien", level: 3, active: false, point_ids: [] },
  { id: "m4", code: "M4", name: "Révision", level: 3, active: true, point_ids: ["p3"], time_element: "scheduled" },
] } }) }));

const part = (over: Partial<DowntimePart> = {}): DowntimePart => ({ from: "2026-03-02T08:00", until: null, minutes: 240, reason_id: null, reason_code: null, reason_name: null, time_element: "unscheduled", note: null, ...over });
const stop = (over: Partial<DowntimeStop> = {}): DowntimeStop => ({
  id: "s1", number: "ARR-2026-00001", status: "OPEN", version: 4, point_id: "p1", point_code: "P1", point_name: "Concasseur", line_code: "L1", timezone: "UTC", equipment_code: "EQ-1",
  started: "2026-03-02T08:00", ended: null, minutes: 240, observation: null, cancel_reason: null, notice_number: null, notice_status: null, order_id: null, order_number: null, to_review: false, review: null, shutdown: null, segments: [part()], ...over,
});
const points = [
  { id: "p1", code: "P1", name: "Concasseur", line_code: "L1", timezone: "Asia/Tokyo", equipment_code: "EQ-1", state: "UNKNOWN", state_since: null, open_stop: null },
  { id: "p2", code: "P2", name: "Broyeur", line_code: "L1", timezone: "UTC", equipment_code: null, state: "STOPPED", state_since: "2026-03-02T08:00", open_stop: "ARR-2026-00001" },
];
let stops: DowntimeStop[];
let plans: DowntimePlans;
let refusal: Error | undefined;
let notices: { number: string; title: string; status: string; breakdown: boolean }[];
type Data = Record<string, unknown> & { limit: number; offset: number };
const sent = (action: string) => request.mock.calls.filter(([, name]) => name === action).map(([, , data]) => data as Data);
const show = (view: "control" | "transactions" = "transactions", canWrite = true, url = "/downtime") => {
  const Screen = view === "control" ? DowntimeControl : DowntimeStops;
  return render(<QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={[url]}>
    <Screen tenant="t-1" rights={{ observe: canWrite, declare: canWrite, correct: canWrite, notify: canWrite, approve: canWrite, export: canWrite }} /></MemoryRouter></QueryClientProvider>);
};
beforeEach(() => {
  stops = [stop()];
  refusal = undefined;
  plans = { tenant_id: "t-1", available: false, total: 0, late: 0, plans: [] };
  notices = [{ number: "AVM-1", title: "Bruit", status: "new", breakdown: false }];
  exported.mockReset();
  request.mockReset();
  request.mockImplementation(async (_tenant: string, action: string, data: Data) => {
    if (action === "snapshot") return { tenant_id: "t-1", total: stops.length, open: 1, to_qualify: 1, to_review: 1, lines_without_shift: [{ id: "l9", code: "L9", name: "Emballage" }], lines_without_bottleneck: [{ id: "l8", code: "L8", name: "Tri" }], limit: data.limit, offset: data.offset, stops: stops.slice(data.offset, data.offset + data.limit), points };
    if (action === "list") return { total: 0, counts: { OPEN: 0, SUBMITTED: 0, APPROVED: 0, RETURNED: 0 }, shifts: [] };
    if (action === "detail") return { tenant_id: "t-1", stop: stops[0], off_shift_minutes: 60, history: [{ version: 1, action: "declare", actor: "Awa", at: "2026-03-02T08:05", reason: null, started: "2026-03-02T08:00", ended: "2026-03-02T12:00" },
        { version: 2, action: "correct", actor: "Issa", at: "2026-03-02T13:00", reason: "Heure du cahier", started: "2026-03-02T08:30", ended: "2026-03-02T12:00" }],
      shifts: [{ code: "JOUR", name: "Jour", day: "2026-03-02", from: "2026-03-02T09:00", until: "2026-03-02T12:00", minutes: 180 }] };
    if (action === "planned") return plans;
    if (action === "gaps") return { tenant_id: "t-1", total: 1, gaps: [{ kind: "end_missing", stop_id: "s1", stop_number: "ARR-2026-00001", notice_id: "n1", notice_number: "AVM-1", notice_type: "PAN", equipment_code: "EQ-1", equipment_name: "Concasseur", criticality: "high", point_code: "P1", started: "2026-03-02T08:00", detail: null }] };
    if (action === "search_notices") return { notices };
    if (action === "checks") return { tenant_id: "t-1", checks: [{ id: "k1", observed: "2026-03-02T08:05", recorded: "2026-03-02T17:00", actor: "Awa", reason: "Oubli", withdrawn: null, withdrawn_by: null, withdraw_reason: null },
      { id: "k2", observed: "2026-03-01T08:00", recorded: "2026-03-01T08:00", actor: "Awa", reason: null, withdrawn: "2026-03-01T09:00", withdrawn_by: "Issa", withdraw_reason: "Mauvaise machine" }] };
    if (refusal) throw refusal;
    return { tenant_id: "t-1", stop: stops[0] };
  });
});

const plan = (over: Partial<DowntimePlan> = {}): DowntimePlan => ({ shutdown_id: "d1", code: "ARR-MARS", name: "Révision", start_date: "2026-03-10", end_date: "2026-03-11", orders: ["OT-1", "OT-2"], point_id: "p1",
  point_code: "P1", point_name: "Concasseur", line_code: "L1", equipment_code: "EQ-1", stop_id: null, stop_number: null, near_number: null, situation: "LATE", ...over });

describe("Arrêts prévus par la Maintenance", () => {
  it("se confirment avec l'heure réelle, que l'écran n'invente pas", async () => {
    plans = { tenant_id: "t-1", available: true, total: 3, late: 1, plans: [plan(), plan({ shutdown_id: "d2", code: "ARR-FUTUR", start_date: "2999-01-01", end_date: "2999-01-02", situation: "TODO" }),
      plan({ shutdown_id: "d3", code: "ARR-FAIT", situation: "DONE", stop_id: "s1", stop_number: "ARR-2026-00001" })] };
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Arrêts prévus (1)" }));
    expect(await screen.findByRole("link", { name: "ARR-2026-00001" })).toHaveAttribute("href", "/downtime/transactions?stop=s1");
    expect(screen.getAllByRole("button", { name: /^Confirmer l'arrêt/ })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Confirmer l'arrêt ARR-MARS de P1" }));
    const form = within(screen.getByRole("dialog", { name: "Confirmer l'arrêt" }));
    expect(form.getByText(/ARR-MARS · Révision : prévu du/)).toBeInTheDocument();
    expect(form.getByLabelText("Point d'arrêt")).toBeDisabled();
    expect(form.getByLabelText("Début de l'arrêt")).toHaveValue("");
    fireEvent.change(form.getByLabelText("Début de l'arrêt"), { target: { value: "2026-03-10T07:30" } });
    fireEvent.click(form.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(sent("declare")[0]).toMatchObject({ point_id: "p1", shutdown_id: "d1", started: "2026-03-10T07:30" }));
  });

  it("restent absents de l'écran sans accès à la Maintenance", async () => {
    show("control");
    expect(await screen.findByText(/La ligne L8 n'a aucun goulot désigné/)).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: /Arrêts prévus/ })).toBeNull();
  });
});

describe("Arrêts réels", () => {
  it("signale une durée à vérifier, puis l'accepte avec un motif", async () => {
    stops = [stop({ status: "CLOSED", ended: "2026-03-04T08:00", minutes: 2880, to_review: true })];
    show("transactions", true, "/downtime?stop=s1");
    fireEvent.click(await screen.findByRole("button", { name: "Accepter la durée" }));
    expect(screen.getByText(/Durée à vérifier : 48 h 00/)).toBeInTheDocument();
    const dialog = within(screen.getByRole("dialog", { name: "Accepter la durée" }));
    fireEvent.change(dialog.getByLabelText("Motif"), { target: { value: "Moteur remplacé" } });
    fireEvent.click(dialog.getByRole("button", { name: "Accepter la durée" }));
    await waitFor(() => expect(sent("accept_duration")[0]).toMatchObject({ stop_id: "s1", version: 4, reason: "Moteur remplacé" }));
  });

  it("nomme au contrôle la ligne suivie sans quart, et garde la période choisie des quarts", async () => {
    show("control");
    expect(await screen.findByText(/La ligne L9 est suivie mais n'a aucun quart/)).toBeInTheDocument();
    fireEvent.mouseDown(screen.getByRole("tab", { name: /Quarts à traiter/ }));
    fireEvent.change(await screen.findByLabelText("Du"), { target: { value: "2026-02-01" } });
    await waitFor(() => expect(sent("list").at(-1)).toMatchObject({ from: "2026-02-01" }));
  });

  it("renvoie la même clé après un refus, pour ne jamais créer deux arrêts", async () => {
    refusal = new Error("L'arrêt ARR-2026-00009 couvre déjà cette période");
    show();
    await waitFor(() => expect(screen.getByRole("button", { name: "Déclarer un arrêt" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Déclarer un arrêt" }));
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
    fireEvent.mouseDown(dialog.getByRole("tab", { name: /Temps par quart/ }), { button: 0 });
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
    stops = Array.from({ length: 600 }, (_, i) => stop({ id: `s${i}`, number: `ARR-${i}` }));
    stops[129].segments = [part({ until: "2026-03-02T09:00", minutes: 60 }), part({ from: "2026-03-02T09:00", minutes: 180 })];
    show();
    expect(await screen.findByText(/500 lignes chargées sur 600/)).toBeInTheDocument();
    fireEvent.click(await screen.findByRole("button", { name: "Excel" }));
    await waitFor(() => expect(exported).toHaveBeenCalled());
    const [format, rows] = exported.mock.calls[0];
    expect(format).toBe("xlsx");
    expect(rows).toHaveLength(601);
    expect(rows.reduce((sum: number, row: { minutes: number }) => sum + row.minutes, 0)).toBe(600 * 240);
  });

  it("n'annonce jamais en marche un point que personne n'a constaté", async () => {
    show("control");
    expect(await screen.findByTestId("dt-state-P1")).toHaveTextContent("Aucune marche constatée");
    expect(within(screen.getByTestId("dt-state-P2")).queryByRole("button", { name: /Constater|Déclarer/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Constater la marche de P1" }));
    await waitFor(() => expect(sent("confirm_running")[0]).toEqual({ point_id: "p1" }));
  });

  it("n'offre aucune écriture sans le droit de déclarer", async () => {
    show("transactions", false);
    fireEvent.click(await screen.findByRole("button", { name: "ARR-2026-00001" }));
    const dialog = within(await screen.findByRole("dialog"));
    expect(await dialog.findByText("Aucun avis lié.")).toBeInTheDocument();
    expect(dialog.queryByRole("button", { name: /Enregistrer|Créer|Annuler|Fractionner/ })).toBeNull();
    expect(dialog.queryByText("Corriger les heures")).toBeNull();
    expect(sent("search_notices")).toHaveLength(0);
  });

  it("corrige les heures avec un motif et montre avant et après", async () => {
    stops = [stop({ status: "CLOSED", ended: "2026-03-02T12:00" })];
    show();
    fireEvent.click(await screen.findByRole("button", { name: "ARR-2026-00001" }));
    const dialog = within(await screen.findByRole("dialog"));
    fireEvent.click(await dialog.findByText("Corriger les heures"));
    fireEvent.change(await screen.findByLabelText("Début de l'arrêt"), { target: { value: "2026-03-02T08:30" } });
    fireEvent.change(screen.getByLabelText("Motif de la correction"), { target: { value: "Heure du cahier" } });
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer la correction" }));
    await waitFor(() => expect(sent("correct")[0]).toEqual({ stop_id: "s1", version: 4, started: "2026-03-02T08:30", ended: "2026-03-02T12:00", reason: "Heure du cahier" }));
    await waitFor(() => expect(screen.queryByLabelText("Motif de la correction")).toBeNull());
    fireEvent.mouseDown(dialog.getByRole("tab", { name: /Historique/ }), { button: 0 });
    expect(dialog.getByText(/Heures corrigées/)).toHaveTextContent(/08:00.*⇒.*08:30.*Heure du cahier/);
  });

  it("prévient la Maintenance dès la déclaration d'une panne, sans jamais créer d'ordre", async () => {
    show();
    await waitFor(() => expect(screen.getByRole("button", { name: "Déclarer un arrêt" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Déclarer un arrêt" }));
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.queryByRole("checkbox")).toBeNull();
    fireEvent.change(dialog.getByLabelText("Point d'arrêt"), { target: { value: "p1" } });
    fireEvent.change(dialog.getByLabelText("Motif"), { target: { value: "m1" } });
    expect(dialog.getByText("Machine EQ-1, non classée.")).toBeInTheDocument();
    expect(dialog.getByText(/ne lance aucune intervention/)).toBeInTheDocument();
    fireEvent.click(dialog.getByRole("checkbox", { name: /prévenir la Maintenance maintenant/ }));
    fireEvent.click(dialog.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(sent("notify_maintenance")).toEqual([{ stop_id: "s1", version: 4, breakdown: true }]));
  });

  it("montre l'écart avec l'avis : prévenir, donner la fin de panne, ou dire qu'aucun avis n'est nécessaire", async () => {
    stops = [stop({ criticality: "medium", breakdown: true, notice_gap: "missing" })];
    const { unmount } = show("transactions", true, "/downtime?stop=s1");
    fireEvent.click((await screen.findAllByRole("button", { name: "Prévenir la Maintenance" }))[0]);
    await waitFor(() => expect(sent("notify_maintenance")).toEqual([{ stop_id: "s1", version: 4 }]));
    await waitFor(() => expect(screen.getByRole("button", { name: "Pas d'avis nécessaire" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Pas d'avis nécessaire" }));
    const window = within(screen.getByRole("dialog", { name: "Pas d'avis nécessaire" }));
    fireEvent.change(window.getByLabelText("Motif"), { target: { value: "Réglage fait sur place" } });
    fireEvent.click(window.getByRole("button", { name: "Pas d'avis nécessaire" }));
    await waitFor(() => expect(sent("withdraw_notice")[0]).toMatchObject({ reason: "Réglage fait sur place" }));
    unmount();
    stops = [stop({ status: "CLOSED", ended: "2026-03-02T12:00", notice_number: "AVM-1", notice_type: "PAN", notice_breakdown: true, notice_gap: "end_missing" })];
    show("transactions", true, "/downtime?stop=s1");
    fireEvent.click(await screen.findByRole("button", { name: "Donner la fin de la panne" }));
    await waitFor(() => expect(sent("end_breakdown")).toEqual([{ stop_id: "s1", version: 4 }]));
  });

  it("demande à la reprise si la panne est terminée, et annule une reprise faite par erreur", async () => {
    stops = [stop({ notice_number: "AVM-1", notice_breakdown: true })];
    const { unmount } = show("transactions", true, "/downtime?stop=s1");
    fireEvent.click(await screen.findByRole("checkbox", { name: "La panne est terminée (avis AVM-1)" }));
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer la reprise" }));
    await waitFor(() => expect(sent("resume")[0]).toMatchObject({ end_breakdown: false }));
    unmount();
    stops = [stop({ status: "CLOSED", ended: "2026-03-02T12:00" })];
    show("transactions", true, "/downtime?stop=s1");
    fireEvent.click(await screen.findByRole("button", { name: "Annuler la reprise" }));
    const window = within(screen.getByRole("dialog", { name: "Annuler la reprise" }));
    fireEvent.change(window.getByLabelText("Motif"), { target: { value: "Pas repartie" } });
    fireEvent.click(window.getByRole("button", { name: "Annuler la reprise" }));
    await waitFor(() => expect(sent("undo_resume")[0]).toMatchObject({ reason: "Pas repartie" }));
  });

  it("liste les écarts avec la Maintenance et mène à l'arrêt et à l'avis", async () => {
    show("control", true, "/downtime/control?tab=gaps");
    expect(await screen.findByText("Fin de panne manquante")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "ARR-2026-00001" })).toHaveAttribute("href", "/downtime/transactions?stop=s1");
    expect(screen.getByRole("link", { name: "PAN · AVM-1" })).toHaveAttribute("href", "/maintenance/transactions?notification=n1");
  });

  it("crée un avis simple par défaut, une panne seulement si on la coche, et propose l'avis de la panne en cours", async () => {
    notices = [{ number: "AVM-9", title: "Panne", status: "new", breakdown: true }, ...notices];
    show();
    fireEvent.click(await screen.findByRole("button", { name: "ARR-2026-00001" }));
    const dialog = within(await screen.findByRole("dialog"));
    expect(await dialog.findByLabelText("Avis de cet équipement")).toHaveValue("AVM-9");
    const breakdown = dialog.getByRole("checkbox", { name: /C'est une panne/ });
    expect(breakdown).not.toBeChecked();
    fireEvent.click(dialog.getByRole("button", { name: "Prévenir la Maintenance" }));
    await waitFor(() => expect(sent("notify_maintenance")[0]).toEqual({ stop_id: "s1", version: 4 }));
    await waitFor(() => expect(dialog.getByRole("button", { name: "Prévenir la Maintenance" })).toBeEnabled());
    fireEvent.click(breakdown);
    fireEvent.click(dialog.getByRole("button", { name: "Prévenir la Maintenance" }));
    await waitFor(() => expect(sent("notify_maintenance")[1]).toMatchObject({ breakdown: true }));
  });

  it("mène à l'avis et à son ordre de travail", async () => {
    stops = [stop({ notice_id: "n1", notice_number: "AVM-1", order_id: "o1", order_number: "OT-7" })];
    show();
    fireEvent.click(await screen.findByRole("button", { name: "ARR-2026-00001" }));
    expect(await screen.findByRole("link", { name: "AVM-1" })).toHaveAttribute("href", "/maintenance/transactions?notification=n1");
    expect(screen.getByRole("link", { name: "Ordre OT-7" })).toHaveAttribute("href", "/maintenance/transactions?tab=orders&order=o1");
  });

  it("ajoute un constat oublié et en retire un faux, avec un motif", async () => {
    show("control");
    fireEvent.click(await screen.findByRole("button", { name: "Constats de P1" }));
    const dialog = within(await screen.findByRole("dialog"));
    fireEvent.change(dialog.getByLabelText("Heure observée"), { target: { value: "2026-03-02T08:05" } });
    fireEvent.change(dialog.getByLabelText("Motif de la saisie tardive"), { target: { value: "Oubli" } });
    fireEvent.click(dialog.getByRole("button", { name: "Ajouter le constat" }));
    await waitFor(() => expect(sent("confirm_running")[0]).toEqual({ point_id: "p1", observed: "2026-03-02T08:05", reason: "Oubli" }));
    expect(await dialog.findByText(/Mauvaise machine/)).toHaveTextContent("Issa");
    const withdraw = dialog.getAllByRole("button", { name: /^Retirer le constat/ });
    expect(withdraw).toHaveLength(1);
    await waitFor(() => expect(withdraw[0]).toBeEnabled());
    fireEvent.click(withdraw[0]);
    fireEvent.change(await screen.findByLabelText("Motif"), { target: { value: "Erreur" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirmer le retrait" }));
    await waitFor(() => expect(sent("withdraw_check")[0]).toEqual({ point_id: "p1", check_id: "k1", reason: "Erreur" }));
  });

  it("donne un motif commun aux seuls arrêts sans motif, puis annule la sélection avec un motif", async () => {
    stops = [stop(), stop({ id: "s2", number: "ARR-2", version: 7, segments: [part({ note: "Bruit" })] }), stop({ id: "s3", number: "ARR-3", segments: [part({ reason_id: "m1", reason_name: "Panne" })] })];
    show();
    fireEvent.click(await screen.findByRole("checkbox", { name: "Sélectionner la page" }));
    fireEvent.click(screen.getByRole("button", { name: "Donner un motif (2)" }));
    fireEvent.change(screen.getByLabelText("Motif"), { target: { value: "m1" } });
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Donner un motif" }));
    await waitFor(() => expect(sent("qualify")).toEqual([{ stop_id: "s1", version: 4, segments: [{ reason_id: "m1", note: "" }] }, { stop_id: "s2", version: 7, segments: [{ reason_id: "m1", note: "Bruit" }] }]));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(await screen.findByRole("checkbox", { name: "Sélectionner ARR-3" }));
    fireEvent.click(screen.getByRole("button", { name: "Annuler l'arrêt (1)" }));
    fireEvent.change(screen.getByLabelText("Motif"), { target: { value: "Doublon" } });
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Annuler l'arrêt" }));
    await waitFor(() => expect(sent("cancel")).toEqual([{ stop_id: "s3", version: 4, reason: "Doublon" }]));
  });

  it("rouvre la vue et l'arrêt donnés par l'adresse, et mène du contrôle à la pièce", async () => {
    const { unmount } = show("transactions", true, "/downtime/transactions?situation=qualify&point=p2&search=EQ-1&stop=s1");
    expect(await screen.findByRole("dialog", { name: "ARR-2026-00001 · P1" })).toBeInTheDocument();
    expect(sent("snapshot")[0]).toMatchObject({ status: "", to_qualify: true, point_id: "p2", search: "EQ-1", limit: 500 });
    unmount();
    show("control", true, "/downtime/control?tab=stops");
    expect(await screen.findByRole("link", { name: "ARR-2026-00001" })).toHaveAttribute("href", "/downtime/transactions?stop=s1");
    expect(sent("snapshot").at(-1)).toMatchObject({ todo: true });
  });

  it("bloque les lignes de l'ancien filtre tant que les nouvelles ne sont pas là", async () => {
    show();
    const old = await screen.findByRole("button", { name: "ARR-2026-00001" });
    request.mockImplementation(() => new Promise(() => undefined));
    fireEvent.change(screen.getByLabelText("Filtrer par point"), { target: { value: "p2" } });
    await waitFor(() => expect(old.closest("[inert]")).not.toBeNull());
  });

  it("cache l'export sans le droit d'exporter", async () => {
    show("transactions", false);
    await screen.findByRole("button", { name: "ARR-2026-00001" });
    expect(screen.queryByRole("button", { name: "Excel" })).toBeNull();
  });
});
