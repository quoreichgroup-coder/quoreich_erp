import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { lastSevenDays, paretoRows, type DowntimeCause, type DowntimeMeasures, type DowntimeOee, type DowntimeReportData } from "@/lib/downtime-report";
import { DowntimeReport } from "./DowntimeReport";

const request = vi.hoisted(() => vi.fn());
const official = vi.hoisted(() => vi.fn(async () => ({ tenant_id: "t-1", total: 0, to_revise: 2, reports: [] })));
const exported = vi.hoisted(() => vi.fn());
vi.mock("@/api/downtime", () => ({ downtimeReportRequest: request, downtimeStopRequest: request, downtimeShiftRequest: request, downtimeOfficialRequest: official }));
vi.mock("@/lib/table-export", async (original) => ({ ...(await original<object>()), exportTable: exported }));
vi.mock("@/components/downtime/DowntimeTrend", () => ({ default: () => <p>courbe</p> }));
vi.mock("@/hooks/use-downtime-master", () => ({ useDowntimeMaster: () => ({ data: {
  sites: [{ id: "z1", code: "S1", name: "Usine" }, { id: "z2", code: "S2", name: "Dépôt" }],
  lines: [{ id: "l1", code: "L1", name: "Ligne", site_id: "z1" }, { id: "l2", code: "L2", name: "Autre", site_id: "z2" }],
  points: [{ id: "p1", code: "P1", name: "Concasseur", line_id: "l1" }, { id: "p2", code: "P2", name: "Broyeur", line_id: "l2" }],
  shifts: [{ id: "q1", code: "J", name: "Jour", site_id: "z1", line_id: null }], reasons: [],
} }) }));

const measures = (over: Partial<DowntimeMeasures> = {}): DowntimeMeasures => ({
  opening: 720, scheduled: 120, flow: 0, minor: 10, unscheduled: 45, unknown: 0, required: 600, retained: 45, coverage: 100, availability: 92.5, availability_low: 92.5, availability_high: 92.5, status: "ok", ...over });
const partial = { unknown: 20, coverage: 96.66, availability: null, availability_low: 89.17, availability_high: 92.5, status: "unknown" } as const;
const cause = (over: Partial<DowntimeCause> = {}): DowntimeCause => ({
  reason_id: "m1", code: "M1", name: "Panne", category: "Mécanique", time_element: "unscheduled", minutes: 45, minor_minutes: 0, stops: 2, ...over });
const rates = (over: Partial<DowntimeOee> = {}): DowntimeOee => ({ status: "ok", required: 480, net: 420, planned: 350, good: 332.5, without_times: 0, no_rate: 0,
  ...(over.status && over.status !== "ok" ? { performance: null, quality: null, oee: null } : { performance: 83.33, quality: 95, oee: 69.27 }), ...over });
let summary: DowntimeReportData;
const sent = (action: string) => request.mock.calls.filter(([, name]) => name === action).map(([, , data]) => data as Record<string, unknown>);
const show = (view: "overview" | "reporting" = "reporting", tab = "availability") => render(<QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={[`/downtime/reporting?tab=${tab}`]}>
  <DowntimeReport tenant="t-1" view={view} rights={{ observe: true, declare: true, correct: true, notify: true, approve: true, export: true }} /></MemoryRouter></QueryClientProvider>);

beforeEach(() => {
  summary = {
    tenant_id: "t-1", from: "2026-03-02", to: "2026-03-08", as_of: "2026-03-08T10:00:00Z", provisional: true,
    rules: { minor_stop_minutes: 10, include_minor_stops: false, check_grace_minutes: 15, exclude_scheduled: true, line_rule: "any_bottleneck" },
    line_totals: measures({ retained: 90, unscheduled: 90, availability: 85, availability_low: 85, availability_high: 85 }),
    lines: [{ ...measures({ retained: 90, availability: 85, availability_low: 85, availability_high: 85 }), id: "l1", code: "L1", name: "Ligne", site_code: "S1", undesignated: 0, bottlenecks: ["P1", "P2"] },
      { ...measures({ unknown: 600, availability: null, availability_low: null, availability_high: null, status: "unknown" }), id: "l3", code: "L3", name: "Emballage", site_code: "S1", undesignated: 600, bottlenecks: [] }],
    totals: measures(partial),
    points: [{ ...measures(), id: "p1", line_id: "l1", code: "P1", name: "Concasseur", line_code: "L1", site_code: "S1", stops: 2 },
      { ...measures(partial), id: "p2", line_id: "l1", code: "P2", name: "Broyeur", line_code: "L1", site_code: "S1", stops: 0 }],
    days: [{ ...measures(), day: "2026-03-02" }, { ...measures({ unknown: 600, availability: null, availability_low: null, availability_high: null, status: "unknown" }), day: "2026-03-03" }],
    pareto: [cause({ minutes: 75, minor_minutes: 10 }), cause({ reason_id: null, code: null, name: null, category: null, minutes: 25, stops: 1 })],
    counts: { started: 2, active: 3, ended: 2, open: 1, to_qualify: 1, mean_minutes: null },
  };
  exported.mockReset();
  request.mockReset();
  request.mockImplementation(async (_tenant: string, action: string) => action === "summary" ? summary
    : action === "contributions" ? { tenant_id: "t-1", total: 1, minutes: 25, stops: [{ id: "s1", number: "ARR-2026-00001", status: "CLOSED", point_code: "P1", line_code: "L1", started: "2026-03-02T08:00", ended: "2026-03-02T08:25", minutes: 25 }] }
      : action === "planned" ? { tenant_id: "t-1", available: true, total: 1, late: 1, plans: [] }
      : action === "list" ? { total: 3, counts: { OPEN: 1, SUBMITTED: 2, APPROVED: 0, RETURNED: 0 }, shifts: [{ status: "OPEN", ended: true }, { status: "SUBMITTED", ended: true }, { status: "SUBMITTED", ended: true }] }
      : { tenant_id: "t-1", total: 0, open: 4, to_qualify: 0, to_review: 1, lines_without_shift: [], lines_without_bottleneck: [{ id: "l3", code: "L3", name: "Emballage" }], stops: [], points: [{ id: "p1", state: "RUNNING" }, { id: "p2", state: "UNKNOWN" }] });
});

describe("Indicateurs provisoires", () => {
  it("donne une fourchette quand la preuve est partielle, rien quand elle manque, et le dit provisoire", async () => {
    show();
    const card = within(await screen.findByTestId("dt-kpi-availability"));
    expect(card.getByText("entre 89,17 % et 92,5 %")).toBeInTheDocument();
    expect(card.getByText(/96,66 % du temps requis/)).toBeInTheDocument();
    expect(screen.getByText("Provisoire, non officiel")).toBeInTheDocument();
    expect(within(screen.getByTestId("dt-kpi-mean")).getByText("Non calculable")).toBeInTheDocument();
    const rows = within(screen.getByRole("table", { name: "Disponibilité par point" })).getAllByRole("row");
    expect(rows[1]).toHaveTextContent("92,5 %");
    expect(rows[2]).toHaveTextContent("entre 89,17 % et 92,5 %");
    expect(within(rows[1]).getByRole("link")).toHaveAttribute("href", "/downtime/transactions?point=p1&from=2026-03-02&to=2026-03-08");
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Disponibilité par jour" }), { button: 0 });
    expect(within(await screen.findByRole("table", { name: "Disponibilité par jour" })).getAllByRole("row")[2]).toHaveTextContent("Non calculable");
  });

  it("ne montre aucun TRS tant que la société ne l'a pas activé", async () => {
    show();
    await screen.findByTestId("dt-kpi-availability");
    expect(screen.queryByTestId("dt-kpi-oee")).toBeNull();
    expect(screen.queryByRole("columnheader", { name: /TRS/ })).toBeNull();
    fireEvent.click(screen.getByTestId("dt-export-points-xlsx"));
    expect(exported.mock.calls[0][2].map((column: { key: string }) => column.key)).not.toContain("oee");
  });

  it("montre les trois taux, la raison d'un taux absent, et les exporte", async () => {
    summary.oee = { basis: "lines", totals: { ...rates({ status: "without_times", without_times: 2 }), computable: 1, parts: 2 }, issues_total: 3, issues: [],
      points: [{ ...rates(), id: "p1", line_id: "l1" }, { ...rates({ status: "without_times", without_times: 2 }), id: "p2", line_id: "l1" }],
      lines: [{ ...rates({ performance: 125 }), id: "l1" }, { ...rates({ status: "no_bottleneck" }), id: "l3" }], days: [] };
    show();
    const card = await screen.findByTestId("dt-kpi-oee");
    expect(card).toHaveTextContent("Non calculable");
    expect(card).toHaveTextContent("Incomplet : 2 confirmations sans heures. Lignes calculables : 1 sur 2.");
    expect(within(card).getByRole("link")).toHaveAttribute("href", "/downtime/control?tab=oee");
    expect(screen.getByTestId("dt-kpi-performance")).toHaveTextContent("Non calculable");
    const rows = within(screen.getByRole("table", { name: "Disponibilité par point" })).getAllByRole("row");
    expect(rows[1]).toHaveTextContent("Performance83,33 %Qualité95 %TRS69,27 %");
    expect(rows[2]).toHaveTextContent("Incomplet : 2 confirmations sans heures.");
    fireEvent.click(screen.getByTestId("dt-export-points-xlsx"));
    expect(exported.mock.calls[0][1].map((row: Record<string, unknown>) => [row.performance, row.quality, row.oee, row.oeeFigure])).toEqual([
      [83.33, 95, 69.27, "Temps prévu des bonnes pièces, sur le temps requis."], ["", "", "Non calculable", "Incomplet : 2 confirmations sans heures."], ["", "", "Non calculable", ""]]);
    expect(sent("summary")[0]).toMatchObject({ with_oee: true });
  });

  it("garde une Performance au-delà de 100 % et demande de vérifier la cadence", async () => {
    summary.oee = { basis: "lines", totals: { ...rates({ performance: 125, oee: 118 }), computable: 1, parts: 1 }, issues_total: 1, issues: [], points: [], lines: [{ ...rates({ performance: 125, oee: 118 }), id: "l1" }], days: [{ ...rates(), day: "2026-03-02" }] };
    show("overview");
    const card = await screen.findByTestId("dt-kpi-oee");
    expect(card).toHaveTextContent("118 %");
    expect(card).toHaveTextContent("cadence prévue à vérifier");
    expect(screen.queryByTestId("dt-kpi-performance")).toBeNull();
    expect(await screen.findByRole("link", { name: /Points à corriger pour le TRS/ })).toHaveAttribute("href", "/downtime/control?tab=oee");
  });

  it("mesure la ligne par ses goulots, nomme celle qui n'en a pas et l'exporte", async () => {
    show("reporting", "lines");
    expect(await screen.findByTestId("dt-kpi-line")).toHaveTextContent("85 %");
    expect(screen.getByTestId("dt-kpi-line")).toHaveTextContent("Un goulot arrêté arrête la ligne.");
    const rows = within(screen.getByRole("table", { name: "Disponibilité par ligne" })).getAllByRole("row");
    expect(rows[1]).toHaveTextContent("P1, P2");
    expect(rows[2]).toHaveTextContent("Non calculable");
    expect(within(rows[2]).getByRole("link", { name: "aucun goulot désigné pendant 10 h 00" })).toHaveAttribute("href", "/downtime/master-data?tab=points");
    fireEvent.click(screen.getByTestId("dt-export-lines-xlsx"));
    expect(exported.mock.calls[0][1].map((row: Record<string, unknown>) => [row.line, row.bottlenecks, row.availability])).toEqual([
      ["L1 · Ligne", "P1, P2", 85], ["L3 · Emballage", "aucun goulot désigné pendant 10 h 00", "Non calculable"], ["Total", "", 85]]);
  });

  it("ne donne aucune mesure de ligne quand un point est choisi", async () => {
    summary = { ...summary, lines: [], line_totals: null };
    show("reporting", "lines");
    expect(await screen.findByText(/un point seul ne dit rien de sa ligne/)).toBeInTheDocument();
    expect(screen.queryByTestId("dt-kpi-line")).toBeNull();
  });

  it("propose les lignes et points du site choisi et retire les choix devenus faux", async () => {
    show();
    fireEvent.change(await screen.findByLabelText("Point d'arrêt"), { target: { value: "p1" } });
    await waitFor(() => expect(sent("summary").at(-1)).toMatchObject({ point_id: "p1" }));
    fireEvent.change(screen.getByLabelText("Site"), { target: { value: "z2" } });
    await waitFor(() => expect(sent("summary").at(-1)).toMatchObject({ site_id: "z2", line_id: "", point_id: "" }));
    expect(within(screen.getByLabelText("Point d'arrêt")).getAllByRole("option").map((option) => option.textContent)).toEqual(["Tous", "P2 · Broyeur"]);
    expect(within(screen.getByLabelText("Quart")).getAllByRole("option")).toHaveLength(1);
  });

  it("détaille une cause avec les mêmes filtres, y compris « à qualifier »", async () => {
    show("reporting", "causes");
    fireEvent.click(await screen.findByRole("button", { name: "À qualifier" }));
    const dialog = within(screen.getByRole("dialog"));
    expect(await dialog.findByRole("button", { name: "ARR-2026-00001" })).toBeInTheDocument();
    expect(dialog.getByText("Arrêts : 1 · Durée : 25 min")).toBeInTheDocument();
    expect(sent("contributions")[0]).toMatchObject({ from: sent("summary").at(-1)?.from, to: sent("summary").at(-1)?.to, site_id: "", line_id: "", point_id: "", shift_id: "", reason: "none", time_element: "unscheduled" });
  });

  it("exporte la période, le caractère provisoire et le total, sans inventer de disponibilité", async () => {
    show();
    fireEvent.click(await screen.findByTestId("dt-export-points-xlsx"));
    const [format, rows, , file, title] = exported.mock.calls[0];
    expect([format, file]).toEqual(["xlsx", "downtime-availability-2026-03-02-2026-03-08"]);
    expect(title).toContain("Provisoire, non officiel");
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({ from: "2026-03-02", availability: 92.5 });
    expect(rows[2]).toMatchObject({ point: "Total", availability: "Non calculable", availabilityLow: 89.17, availabilityHigh: 92.5, figure: expect.stringContaining("96,66\u00a0%") });
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Causes des arrêts" }), { button: 0 });
    fireEvent.click(await screen.findByTestId("dt-export-causes-pdf"));
    expect(exported.mock.calls[1][1].map((row: { reason: string; cumulative: number }) => [row.reason, row.cumulative])).toEqual([["M1 · Panne", 75], ["À qualifier", 100]]);
  });

  it("montre les sept derniers jours et l'état présent au tableau de bord, sans filtre ni export", async () => {
    show("overview");
    expect(await screen.findByText("En ce moment : 1 en marche, 0 à l'arrêt, 1 sans constat.")).toBeInTheDocument();
    expect(await screen.findByRole("link", { name: /Quarts à approuver\s*2/ })).toHaveAttribute("href", "/downtime/shifts?status=SUBMITTED");
    expect(screen.getByRole("link", { name: /Rapports officiels à réviser\s*2/ })).toHaveAttribute("href", "/downtime/reporting?tab=official&status=TO_REVISE");
    expect(screen.getByRole("link", { name: /Durées à vérifier\s*1/ })).toHaveAttribute("href", "/downtime/transactions?situation=review");
    expect(screen.getByRole("link", { name: /Arrêts ouverts\s*4/ })).toHaveAttribute("href", "/downtime/transactions?situation=open");
    expect(screen.getByRole("link", { name: /Lignes sans goulot\s*1/ })).toHaveAttribute("href", "/downtime/master-data?tab=points");
    expect(screen.getByRole("link", { name: /Arrêts prévus à confirmer\s*1/ })).toHaveAttribute("href", "/downtime/transactions?situation=planned");
    expect(screen.queryByText("Quarts renvoyés")).toBeNull();
    expect(screen.queryByLabelText("Site")).not.toBeInTheDocument();
    expect(screen.queryByText("Causes des arrêts")).not.toBeInTheDocument();
  });

  it("garde les filtres à l'écran quand la période est refusée", async () => {
    request.mockRejectedValue(new Error("Période invalide"));
    show();
    expect(await screen.findByRole("alert")).toHaveTextContent("Période invalide");
    expect(screen.getByLabelText("Du")).toBeInTheDocument();
  });

  it("calcule la période par défaut et le Pareto", () => {
    expect(lastSevenDays(new Date("2026-03-08T12:00:00"))).toMatchObject({ from: "2026-03-02", to: "2026-03-08" });
    expect(paretoRows([])).toEqual([]);
    expect(paretoRows([cause({ minutes: 60 }), cause({ minutes: 30, time_element: "flow" })]).map((one) => [one.key, Math.round(one.share), one.width])).toEqual([["m1-unscheduled", 67, 100], ["m1-flow", 33, 50]]);
  });
});
