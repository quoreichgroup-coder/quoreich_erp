import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { DowntimeMasterData } from "./DowntimeMasterData";
import { DowntimeRulesCard } from "./DowntimeRulesCard";

const request = vi.hoisted(() => vi.fn());
vi.mock("@/api/downtime", () => ({ downtimeMasterRequest: request }));

const common = { active: true, version: 3 };
const master = {
  tenant_id: "t-1",
  settings: { minor_stop_minutes: 10, include_minor_stops: false, line_rule: "any_bottleneck", late_entry_hours: null, reason_required: false, oee_enabled: false, notice_rules: { high: "auto", medium: "propose", low: "none", none: "propose" }, notice_delay_minutes: 10, notice_link_hours: 24, notice_gap_minutes: 15, cancel_own_only: true, check_grace_minutes: 15, exclude_scheduled: true, version: 0 },
  sites: [{ id: "s1", code: "S1", name: "Usine", timezone: "Africa/Ouagadougou", active: true }, { id: "s2", code: "S2", name: "Annexe", timezone: "UTC", active: true }],
  work_centers: [{ id: "w1", code: "W1", name: "Concassage", site_id: "s1", active: true }, { id: "w2", code: "W2", name: "Broyage", site_id: "s2", active: true }],
  calendars: [],
  lines: [{ ...common, id: "l1", code: "L1", name: "Ligne 1", site_id: "s1" }, { ...common, id: "l2", code: "L2", name: "Ligne 2", site_id: "s1" }],
  points: [{ ...common, id: "p1", code: "P1", name: "Concasseur", line_id: "l1", work_center_id: "w1", equipment_code: "EQ-1", equipment_name: "CR 1", bottleneck: true, valid_from: "2026-01-01", valid_to: null }],
  reasons: [{ ...common, id: "f", code: "F", name: "Famille", parent_id: null, level: 1, time_element: null, point_ids: [] },
    { ...common, id: "c", code: "C", name: "Catégorie", parent_id: "f", level: 2, time_element: null, point_ids: [] }],
  shifts: [],
};
const show = (tab: string, canManage = true) => render(<QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={[`/downtime/master-data?tab=${tab}`]}>
  <DowntimeMasterData tenant="t-1" canManage={canManage} canExport /></MemoryRouter></QueryClientProvider>);
const saved = (action: string) => request.mock.calls.find(([, name]) => name === action)?.[2];
let refusal: Error | undefined;
beforeEach(() => {
  refusal = undefined; request.mockReset();
  request.mockImplementation(async (_tenant: string, action: string) => {
    if (action === "snapshot") return master;
    if (action === "search_equipment") return { tenant_id: "t-1", equipment: [] };
    if (refusal) throw refusal;
    return { tenant_id: "t-1" };
  });
});

const ask = vi.hoisted(() => vi.fn(async () => true));
vi.mock("@/lib/app-dialogs", async (original) => ({ ...(await original<object>()), appConfirm: ask }));

describe("Données de base Downtime", () => {
  it("n'offre que les centres de travail du site de la ligne et renvoie la version lue", async () => {
    show("points");
    fireEvent.click(await screen.findByRole("button", { name: "Modifier P1" }));
    const centers = within(screen.getByLabelText("Poste de production")).getAllByRole("option").map((option) => option.textContent);
    expect(centers).toEqual(["Choisir…", "W1 · Concassage"]);
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(saved("save_point")).toMatchObject({ id: "p1", version: 3, line_id: "l1", work_center_id: "w1", equipment_code: "EQ-1", bottleneck: true });
  });

  it("date aussi un changement de goulot, et règle l'arrêt de la ligne", async () => {
    const first = show("points");
    fireEvent.click(await screen.findByRole("button", { name: "Modifier P1" }));
    fireEvent.click(screen.getByLabelText("Goulot de la ligne"));
    fireEvent.change(screen.getByLabelText("Changement valable depuis le"), { target: { value: "2026-03-05" } });
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(saved("save_point")).toMatchObject({ line_id: "l1", bottleneck: false, line_from: "2026-03-05" }));
    first.unmount();
    render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><DowntimeRulesCard tenant="t-1" canEdit /></MemoryRouter></QueryClientProvider>);
    fireEvent.change(await screen.findByLabelText("Arrêt d'une ligne à plusieurs goulots"), { target: { value: "all_bottlenecks" } });
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(saved("save_settings")).toMatchObject({ line_rule: "all_bottlenecks" }));
  });

  it("date un changement de ligne et avertit d'une date passée", async () => {
    show("points");
    fireEvent.click(await screen.findByRole("button", { name: "Modifier P1" }));
    // La date déjà enregistrée n'est pas une nouveauté : aucun avertissement.
    expect(screen.queryByRole("note")).toBeNull();
    expect(screen.queryByLabelText("Changement valable depuis le")).toBeNull();
    fireEvent.change(screen.getByLabelText("Ligne"), { target: { value: "l2" } });
    fireEvent.change(screen.getByLabelText("Poste de production"), { target: { value: "w1" } });
    fireEvent.change(screen.getByLabelText("Changement valable depuis le"), { target: { value: "2026-03-05" } });
    fireEvent.change(screen.getByLabelText("Valable du"), { target: { value: "2025-12-01" } });
    expect(screen.getByRole("note")).toHaveTextContent("depuis le 01/12/2025, les quarts sans constat");
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(saved("save_point")).toMatchObject({ line_id: "l2", line_from: "2026-03-05" }));
  });

  it("demande l'effet sur le temps au seul troisième niveau", async () => {
    show("reasons");
    fireEvent.click(await screen.findByRole("button", { name: "Ajouter un motif" }));
    expect(screen.queryByLabelText("Effet sur le temps")).toBeNull();
    fireEvent.change(screen.getByLabelText("Rattaché à"), { target: { value: "c" } });
    fireEvent.change(screen.getByLabelText("Effet sur le temps"), { target: { value: "flow" } });
    fireEvent.change(screen.getByLabelText("Code"), { target: { value: "M1" } });
    fireEvent.change(screen.getByLabelText("Libellé"), { target: { value: "Motif" } });
    fireEvent.click(screen.getByLabelText("P1"));
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(saved("save_reason")).toMatchObject({ parent_id: "c", time_element: "flow", point_ids: ["p1"] }));
  });

  it("garde le formulaire ouvert avec le motif du refus", async () => {
    refusal = new Error("Ce quart chevauche le quart JOUR");
    show("shifts");
    fireEvent.click(await screen.findByRole("button", { name: "Ajouter un quart" }));
    for (const [label, value] of [["Code", "Q"], ["Libellé", "Quart"], ["Site", "s1"], ["Début", "06:00"], ["Fin", "18:00"], ["Pauses", "midi"]]) {
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    }
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Pauses illisibles");
    expect(saved("save_shift")).toBeUndefined();
    fireEvent.change(screen.getByLabelText("Pauses"), { target: { value: "12:00-12:30" } });
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("chevauche le quart JOUR"));
    expect(saved("save_shift")).toMatchObject({ breaks: [{ start: "12:00", end: "12:30" }] });
  });

  it("désactive la sélection avec la fiche complète", async () => {
    show("points");
    fireEvent.click(await screen.findByRole("checkbox", { name: "Sélectionner P1" }));
    fireEvent.click(screen.getByRole("button", { name: "Désactiver (1)" }));
    await waitFor(() => expect(saved("save_point")).toMatchObject({ id: "p1", version: 3, active: false, line_id: "l1", work_center_id: "w1", equipment_code: "EQ-1", bottleneck: true, valid_from: "2026-01-01" }));
    expect(ask).toHaveBeenCalledWith("Désactiver 1 fiche ?");
  });

  it("reste en lecture seule sans le droit", async () => {
    show("lines", false);
    expect(await screen.findByText("L1")).toBeVisible();
    expect(screen.queryByRole("button", { name: /Ajouter|Modifier/ })).toBeNull();
  });

  it("envoie les règles avec la version lue", async () => {
    render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><DowntimeRulesCard tenant="t-1" canEdit /></MemoryRouter></QueryClientProvider>);
    fireEvent.change(await screen.findByLabelText("Micro-arrêt : jusqu'à (minutes)"), { target: { value: "5" } });
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(saved("save_settings")).toMatchObject({ minor_stop_minutes: "5", late_entry_hours: "", version: 0 }));
  });

  it("active le TRS et rappelle que Production doit exiger les heures", async () => {
    request.mockImplementation(async (_tenant: string, action: string) => action === "snapshot" ? { ...master, oee_source: { production: true, times_required: false } } : { tenant_id: "t-1" });
    render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><DowntimeRulesCard tenant="t-1" canEdit /></MemoryRouter></QueryClientProvider>);
    const box = await screen.findByLabelText("Calculer le TRS");
    expect(box).not.toBeChecked();
    expect(screen.queryByRole("note")).toBeNull();
    fireEvent.click(box);
    expect(within(screen.getByRole("note")).getByRole("link", { name: "Ouvrir les réglages de Production" })).toHaveAttribute("href", "/production/settings");
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(saved("save_settings")).toMatchObject({ oee_enabled: true }));
  });

  it("règle l'avis de maintenance selon la classe de la machine", async () => {
    render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><DowntimeRulesCard tenant="t-1" canEdit /></MemoryRouter></QueryClientProvider>);
    fireEvent.mouseDown(await screen.findByRole("tab", { name: "Avis de maintenance" }));
    expect(screen.getByLabelText("classe A (élevée)")).toHaveValue("auto");
    fireEvent.change(screen.getByLabelText("classe B (moyenne)"), { target: { value: "auto" } });
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(saved("save_settings")).toMatchObject({ notice_rules: { high: "auto", medium: "auto", low: "none", none: "propose" }, notice_delay_minutes: "10" }));
  });
});
