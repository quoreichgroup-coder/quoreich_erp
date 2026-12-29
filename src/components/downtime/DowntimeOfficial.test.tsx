import { beforeEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { i18n } from "@/i18n";
import { lastMonth, officialDocument, validPeriod, type OfficialContent, type OfficialDetail, type OfficialPreview } from "@/lib/downtime-official";
import { DowntimeOfficial } from "./DowntimeOfficial";

// Panneau et fenêtres : le calcul des rôles accessibles est lent sur une machine chargée.
vi.setConfig({ testTimeout: 15_000 });
const request = vi.hoisted(() => vi.fn());
vi.mock("@/api/downtime", () => ({ downtimeOfficialRequest: request }));
vi.mock("@/components/DocumentDetail", () => ({ DocumentPrintButtons: () => null }));
vi.mock("@/hooks/use-downtime-master", () => ({ useDowntimeMaster: () => ({ data: { sites: [{ id: "z1", code: "S1", name: "Usine" }], lines: [{ id: "l1", code: "L1", name: "Ligne", site_id: "z1" }] } }) }));

const totals = { opening: 0, scheduled: 0, flow: 0, minor: 0, unscheduled: 0, unknown: 0, required: 1200, retained: 60, coverage: 100, availability: 95, availability_low: null, availability_high: null, status: "ok" as const };
const content: OfficialContent = {
  timezone: "UTC", totals, stops_total: 1, shifts_total: 1, days: [{ ...totals, day: "2026-03-02" }], points: [{ ...totals, id: "p1", line_id: "l1", code: "P1", name: "Concasseur", line_code: "L1", stops: 1 }],
  causes: [{ reason_id: "m1", code: "M1", name: "Panne", category: null, time_element: "unscheduled", minutes: 60, minor_minutes: 0, stops: 1 }], rules: [{ minor_stop_minutes: 10, include_minor_stops: false, exclude_scheduled: true, shifts: 1 }],
  long_stops: [{ number: "ARR-1", point_code: "P1", started: "2026-03-01T08:00", ended: "2026-03-03T08:00", reason: "Moteur remplacé", actor: "Awa" }],
};
const shift = { line_id: "l1", day: "2026-03-02", shift_id: "q1", line_code: "L1", shift_code: "J" };
const detail: OfficialDetail = {
  tenant_id: "t-1", id: "r1", number: "RAR-2026-00001", status: "PUBLISHED", version: 2, shown_version: 2, from: "2026-03-01", to: "2026-03-31", site_id: "z1", line_id: null, site_code: "S1", site_name: "Usine", line_code: null, line_name: null,
  content, reason: "Fin corrigée", published_name: "Awa", published_at: "2026-04-01T08:00", withdrawn_name: null, withdrawn_at: null, withdraw_reason: null,
  versions: [{ version: 2, published_name: "Awa", published_at: "2026-04-01T08:00", reason: "Fin corrigée" }, { version: 1, published_name: "Awa", published_at: "2026-03-31T08:00", reason: null }],
  shifts: [{ ...shift, revision: 1, approved_name: "Issa", changed: true, status: "RETURNED", totals }],
};
let preview: OfficialPreview;
const sent = (action: string) => request.mock.calls.filter(([, name]) => name === action).map(([, , data]) => data as Record<string, unknown>);
const show = (publish = true, url = "/downtime/reporting?tab=official") => render(<QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={[url]}>
  <DowntimeOfficial tenant="t-1" rights={{ observe: true, declare: true, correct: true, notify: true, approve: true, reopen: true, publish, export: true }} /></MemoryRouter></QueryClientProvider>);
beforeEach(() => {
  preview = { tenant_id: "t-1", content, blockers: {}, seen: "vu-1", current: null };
  request.mockReset();
  request.mockImplementation(async (_tenant: string, action: string) => action === "list"
    ? { tenant_id: "t-1", total: 1, to_revise: 1, reports: [{ id: "r1", number: detail.number, status: "PUBLISHED", version: 2, from_day: detail.from, to_day: detail.to, site_code: "S1", site_name: "Usine", line_code: null, line_name: null, totals, line_totals: null, published_name: "Awa", published_at: detail.published_at, to_revise: true }] }
    : action === "preview" ? preview : detail);
});

it("publie exactement l'aperçu affiché, sur le mois précédent", async () => {
  show();
  fireEvent.click(await screen.findByRole("button", { name: "Préparer un rapport" }));
  fireEvent.click(await screen.findByRole("button", { name: "Publier le rapport" }));
  await waitFor(() => expect(sent("publish")[0]).toMatchObject({ site_id: "z1", line_id: "", ...lastMonth(), version: 0, seen: "vu-1" }));
  expect(await screen.findByRole("dialog", { name: "RAR-2026-00001 · Version 2" })).toBeInTheDocument();
});

it("montre et imprime la ligne, sauf dans un rapport d'avant sa mesure", () => {
  const t = i18n.getFixedT("fr", "downtime"), before = officialDocument(detail, t);
  expect(before.footer.map(([label]) => label)).not.toContain("Disponibilité des lignes");
  const line = { ...totals, availability: 85, id: "l1", code: "L1", name: "Ligne", undesignated: 0, unmeasured: 1, bottlenecks: ["P1"] };
  const printed = officialDocument({ ...detail, content: { ...content, line_totals: { ...totals, availability: 85 }, lines: [line], rules: [{ ...content.rules[0], line_rule: "any_bottleneck" }] } }, t);
  expect(printed.footer.at(-1)).toEqual(["Disponibilité des lignes", "85\u00a0%", true]);
  expect(printed.notes).toContain("L1 · Ligne : 85\u00a0% · Goulots : 1 quart approuvé avant la mesure de ligne · P1");
  expect(printed.notes).toContain("Un goulot arrêté arrête la ligne");
});

it("dit ce qui bloque et mène au quart à approuver", async () => {
  preview.blockers = { missing: { total: 120, shifts: [{ ...shift, status: "OPEN" }] }, long_stops: [{ id: "s1", number: "ARR-1", point_code: "P1" }] };
  show();
  fireEvent.click(await screen.findByRole("button", { name: "Préparer un rapport" }));
  const before = within(await screen.findByRole("region", { name: "À régler avant de publier" }));
  expect(before.getByText(/120 quarts ne sont pas approuvés/)).toBeInTheDocument();
  expect(before.getByRole("link", { name: /J · L1/ })).toHaveAttribute("href", "/downtime/shifts?record=2026-03-02_l1_q1");
  expect(before.getByRole("link", { name: "ARR-1 · P1" })).toHaveAttribute("href", "/downtime/transactions?stop=s1");
  expect(screen.getByRole("button", { name: "Publier le rapport" })).toBeDisabled();
});

it("propose une nouvelle version, avec son motif, quand un quart a changé", async () => {
  preview.current = { id: "r1", number: detail.number, version: 2, unchanged: false };
  show(true, "/downtime/reporting?tab=official&official=r1");
  expect(await screen.findByText(/Un quart de ce rapport a été rouvert/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Préparer une nouvelle version" }));
  fireEvent.click(await screen.findByRole("button", { name: "Publier la nouvelle version" }));
  const dialog = within(screen.getByRole("dialog", { name: "Publier la nouvelle version" }));
  fireEvent.change(dialog.getByLabelText("Motif"), { target: { value: "Heures corrigées" } });
  fireEvent.click(dialog.getByRole("button", { name: "Publier la nouvelle version" }));
  await waitFor(() => expect(sent("publish")[0]).toMatchObject({ from: detail.from, to: detail.to, version: 2, reason: "Heures corrigées" }));
});

it("retire avec un motif ; sans le droit, la lecture seule", async () => {
  const first = show(true, "/downtime/reporting?tab=official&official=r1");
  fireEvent.click(await screen.findByRole("button", { name: "Retirer le rapport" }));
  const dialog = within(screen.getByRole("dialog", { name: "Retirer le rapport" }));
  fireEvent.change(dialog.getByLabelText("Motif"), { target: { value: "Mauvais site" } });
  fireEvent.click(dialog.getByRole("button", { name: "Retirer le rapport" }));
  await waitFor(() => expect(sent("withdraw")[0]).toEqual({ report_id: "r1", version: 2, reason: "Mauvais site" }));
  first.unmount();
  show(false, "/downtime/reporting?tab=official&official=r1");
  await screen.findByTestId("dt-official-availability");
  expect(screen.queryByRole("button", { name: "Retirer le rapport" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Préparer un rapport" })).toBeNull();
});

it("imprime la version affichée, ses causes et ses réserves", () => {
  const printed = officialDocument(detail, i18n.getFixedT("fr", "downtime"));
  expect(printed.fileName).toBe("RAR-2026-00001-v2");
  expect(printed.footer.at(-1)).toEqual(["Disponibilité", "95\u00a0%", true]);
  expect(printed.notes).toContain("M1 · Panne : 1 h 00");
  expect(printed.notes).toContain("durée acceptée par Awa : Moteur remplacé");
});

it("propose le mois précédent, janvier compris", () => {
  expect(lastMonth(new Date(2027, 0, 5))).toEqual({ from: "2026-12-01", to: "2026-12-31" });
  expect(lastMonth(new Date(2028, 2, 31))).toEqual({ from: "2028-02-01", to: "2028-02-29" });
});

it("n'interroge pas la base pour une période en cours de frappe", async () => {
  show();
  fireEvent.click(await screen.findByRole("button", { name: "Préparer un rapport" }));
  await screen.findByRole("button", { name: "Publier le rapport" });
  fireEvent.change(screen.getByLabelText("Du"), { target: { value: "0002-12-01" } });
  expect(screen.getByText("Un an au plus, avec la fin après le début.")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Publier le rapport" })).toBeNull();
  expect(sent("preview")).toHaveLength(1);
  expect(validPeriod({ from: "2026-01-01", to: "2027-01-01" })).toBe(true);
  expect(validPeriod({ from: "2026-01-02", to: "2026-01-01" })).toBe(false);
});
