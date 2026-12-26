import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import { MaintenanceWarranties, WarrantyNotice, WarrantySettingsCard } from "../MaintenanceWarranties";
import type { MaintenanceSetup } from "@/lib/maintenance";

const io = vi.hoisted(() => ({ result: {} as Record<string, unknown>, reads: [] as unknown[][], run: null as unknown as ReturnType<typeof vi.fn> }));
vi.mock("@/hooks/use-maintenance", () => ({
  useMaintenanceRead: (_t: string, action: string, data: unknown, enabled = true) => { io.reads.push([action, data, enabled]); return enabled ? io.result : {}; },
  useMaintenanceRun: () => ({ run: io.run, busy: false }),
  useMaintenanceMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
  maintenanceErrorMessage: (e: unknown) => String(e),
}));
// Le menu des dispositions a ses propres tests et demande une session.
vi.mock("@/components/maintenance/common/grid-layouts", () => ({ GridLayoutMenu: () => null }));
beforeEach(() => { io.reads = []; io.run = vi.fn().mockResolvedValue({}); });

const row = (over: Record<string, unknown> = {}) => ({
  id: "w1", version: 2, equipment_id: "e1", equipment_code: "CMP-01", equipment_name: "Compresseur", kind: "supplier", supplier_id: "s1",
  guarantor: null, guarantor_name: "Atlas Garant", starts_on: "2026-01-01", ends_on: "2027-12-31", coverage: "both", contract_ref: "CT-1",
  note: null, active: true, point_id: null, counter_limit: null, point_code: null, point_label: null, unit: null, reading: null,
  reading_at: null, state: "active", days_left: 20, expiring: true, ...over,
});
const data = (over: Record<string, unknown> = {}) => ({ data: {
  today: "2026-12-23", check: "warn", alert_days: 30, asset_warranty_expiry: null, warranties: [row()],
  equipment: [{ id: "e1", code: "CMP-01", name: "Compresseur" }], suppliers: [{ id: "s1", name: "Atlas Garant" }],
  counters: [{ id: "p1", equipment_id: "e1", code: "H", label: "Heures", unit: "h" }], ...over }, isPending: false });
const setup = (rights: string[], settings: Record<string, unknown> = {}) => ({
  permissions: Object.fromEntries(rights.map((r) => [`maintenance.${r}`, true])), settings: { version: 4, ...settings },
}) as unknown as MaintenanceSetup;
const mount = (ui: React.ReactElement) => render(<MemoryRouter>{ui}</MemoryRouter>);

it("bandeau : équipement sous garantie, garant et terme ; rien sans équipement ni contrôle désactivé", () => {
  io.result = data();
  const { unmount } = mount(<WarrantyNotice tenantId="t" equipmentId="e1" />);
  expect(io.reads[0]).toEqual(["read_warranties", { equipment_id: "e1" }, true]);
  const notice = screen.getByRole("status");
  expect(notice).toHaveTextContent("Équipement sous garantie");
  expect(notice).toHaveTextContent("Atlas Garant");
  expect(notice).toHaveTextContent("31/12/2027");
  expect(screen.queryByRole("alert")).toBeNull();
  unmount();
  mount(<WarrantyNotice tenantId="t" equipmentId="" />);
  expect(screen.queryByRole("status")).toBeNull();
  io.result = data({ check: "off" });
  mount(<WarrantyNotice tenantId="t" equipmentId="e1" />);
  expect(screen.queryByRole("status")).toBeNull();
});

it("liste : sans droit de saisie ni d'export, ni bouton de création ni listes de choix demandées, export bloqué", () => {
  io.result = data();
  mount(<MaintenanceWarranties tenantId="t" setup={setup(["notify"])} />);
  expect(io.reads[0]).toEqual(["read_warranties", {}, true]);
  expect(screen.queryByRole("button", { name: "Nouvelle garantie" })).toBeNull();
  expect(screen.queryByRole("button", { name: /Modifier/ })).toBeNull();
  for (const b of screen.getAllByRole("button", { name: /Exporter les garanties/ })) expect(b).toBeDisabled();
  expect(screen.getByText("Fin dans 20 j")).toBeInTheDocument();
});

it("saisie : la garantie au compteur part avec le compteur et sa valeur de fin", async () => {
  io.result = data({ warranties: [] });
  mount(<MaintenanceWarranties tenantId="t" setup={setup(["master_data"])} />);
  expect(io.reads[0]).toEqual(["read_warranties", { options: true }, true]);
  fireEvent.click(screen.getByRole("button", { name: "Nouvelle garantie" }));
  const save = screen.getByRole("button", { name: "Enregistrer" });
  expect(save).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Équipement *"), { target: { value: "e1" } });
  fireEvent.change(screen.getByLabelText("Fournisseur *"), { target: { value: "s1" } });
  fireEvent.change(screen.getByLabelText("Fin *"), { target: { value: "2027-12-31" } });
  expect(save).toBeEnabled();
  fireEvent.change(screen.getByLabelText("Compteur de fin de garantie"), { target: { value: "p1" } });
  expect(save).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Valeur de fin au compteur *"), { target: { value: "4 000" } });
  fireEvent.click(save);
  expect(io.run.mock.calls[0][0]).toBe("save_warranty");
  expect(io.run.mock.calls[0][1]).toMatchObject({ equipment_id: "e1", kind: "supplier", supplier_id: "s1", starts_on: "2026-12-23",
    ends_on: "2027-12-31", point_id: "p1", counter_limit: 4000 });
});

it("rapport : s'ouvre sur les garanties arrivant à terme, en lecture seule", () => {
  io.result = data({ warranties: [row(), row({ id: "w2", equipment_code: "PMP-02", expiring: false, days_left: 300 })] });
  mount(<MaintenanceWarranties tenantId="t" setup={setup(["master_data", "export"])} mode="report" />);
  expect(screen.getByLabelText("Afficher")).toHaveValue("expiring");
  expect(screen.getByText("CMP-01")).toBeInTheDocument();
  expect(screen.queryByText("PMP-02")).toBeNull();
  expect(screen.queryByRole("button", { name: "Nouvelle garantie" })).toBeNull();
  fireEvent.change(screen.getByLabelText("Afficher"), { target: { value: "all" } });
  expect(screen.getByText("PMP-02")).toBeInTheDocument();
});

it("fiche d'équipement : la date des Immobilisations est une information tant qu'aucune garantie n'est saisie", () => {
  io.result = data({ warranties: [], asset_warranty_expiry: "2027-06-30" });
  mount(<MaintenanceWarranties tenantId="t" setup={setup(["master_data"])} equipmentId="e1" />);
  expect(io.reads[0]).toEqual(["read_warranties", { equipment_id: "e1", options: true }, true]);
  expect(screen.getByTestId("eam-warranty-asset")).toHaveTextContent("30/06/2027");
  expect(screen.queryByLabelText("Afficher")).toBeNull();
});

it("paramètres : délai vide = aucune alerte ; un délai hors limites bloque l'enregistrement", async () => {
  mount(<WarrantySettingsCard tenantId="t" setup={setup(["settings"], { warranty_check: "warn", warranty_alert_days: 30 })} />);
  const save = screen.getByRole("button", { name: "Enregistrer le contrôle de garantie" });
  expect(save).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Alerte avant la fin de garantie (jours)"), { target: { value: "0" } });
  expect(save).toBeDisabled();
  expect(screen.getByText(/entre 1 et 3650/)).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Alerte avant la fin de garantie (jours)"), { target: { value: "" } });
  fireEvent.change(screen.getByLabelText("Contrôle de garantie"), { target: { value: "reason" } });
  fireEvent.click(save);
  expect(io.run.mock.calls[0].slice(0, 2)).toEqual(["save_settings", { warranty_check: "reason", warranty_alert_days: null, expected_version: 4 }]);
});
