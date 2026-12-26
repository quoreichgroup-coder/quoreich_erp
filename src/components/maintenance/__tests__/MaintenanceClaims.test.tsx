import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import { ClaimSettingsCard, MaintenanceClaims, UnclaimedReport } from "../MaintenanceClaims";
import type { MaintenanceSetup } from "@/lib/maintenance";

const io = vi.hoisted(() => ({ results: {} as Record<string, unknown>, reads: [] as unknown[][], run: null as unknown as ReturnType<typeof vi.fn> }));
vi.mock("@/hooks/use-maintenance", () => ({
  useMaintenanceRead: (_t: string, action: string, data: unknown, enabled = true) => {
    io.reads.push([action, data, enabled]);
    return enabled ? { data: io.results[action], isPending: false } : {};
  },
  useMaintenanceRun: () => ({ run: io.run, busy: false }),
  useMaintenanceMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
  maintenanceErrorMessage: (e: unknown) => String(e),
}));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "u1" } }), useOptionalAuth: () => ({ user: { id: "u1" } }) }));
vi.mock("@/components/DocumentDetail", () => ({ DocumentPrintButtons: () => null }));
// Le menu des dispositions a ses propres tests et demande une session.
vi.mock("@/components/maintenance/common/grid-layouts", () => ({ GridLayoutMenu: () => null }));
beforeEach(() => { io.reads = []; io.results = {}; io.run = vi.fn().mockResolvedValue({}); });

const line = (over: Record<string, unknown> = {}) => ({
  id: "l1", position: 1, kind: "parts", item_id: "i1", item_code: "FILTRE", description: "FILTRE Filtre", quantity: 2, source_amount: 200,
  claimed_amount: 200, granted_amount: null, return_required: false, return_due: null, returned_on: null, return_ref: null, ...over,
});
const claim = (over: Record<string, unknown> = {}) => ({
  id: "c1", version: 3, number: "RG-2026-0001", status: "draft", work_order_id: "o1", order_number: "OTM-2026-0007", order_title: "Fuite",
  order_status: "released", equipment_id: "e1", equipment_code: "CMP-01", equipment_name: "Compresseur", warranty_id: "w1",
  warranty_kind: "supplier", warranty_ends_on: "2027-12-31", warranty_contract_ref: "CT-1", guarantor_name: "Atlas Garant", coverage: "both",
  failure_date: "2026-12-10", claim_deadline: null, supplier_ref: null, note: null, created_by: "u1", created_by_name: "Awa",
  created_at: "2026-12-11T08:00:00Z", sent_on: null, sent_by: null, decided_on: null, decision_reason: null, settlement_mode: null,
  settlement_ref: null, settled_on: null, cancel_reason: null, claimed_total: 350, granted_total: null, returns_pending: 0,
  lines: [line(), line({ id: "l2", kind: "labour", item_id: null, item_code: null, description: "Main-d'œuvre", quantity: 3, source_amount: 150, claimed_amount: 150 })],
  ...over,
});
const unclaimed = { order_id: "o9", order_number: "OTM-2026-0009", order_title: "Roulement", order_status: "in_progress", equipment_id: "e2",
  equipment_code: "PMP-02", equipment_name: "Pompe", failure_date: "2026-12-15", warranty_id: "w2", warranty_kind: "manufacturer",
  guarantor_name: "Constructeur", coverage: "parts", warranty_ends_on: "2027-06-30", claim_deadline: "2027-01-14", days_left: 22 };
const claims = (over: Record<string, unknown> = {}) => ({ today: "2026-12-23", claim_days: 30, second_person: false, can_claim: true,
  claims: [claim()], unclaimed: [unclaimed], ...over });
const setup = (rights: string[], settings: Record<string, unknown> = {}) => ({
  permissions: Object.fromEntries(rights.map((r) => [`maintenance.${r}`, true])), settings: { version: 4, ...settings },
}) as unknown as MaintenanceSetup;
const mount = (ui: React.ReactElement) => render(<MemoryRouter>{ui}</MemoryRouter>);

it("sans droit de réclamer ni de voir les rapports : rien n'est lu ni montré", () => {
  io.results.read_warranty_claims = claims();
  const { container } = mount(<MaintenanceClaims tenantId="t" setup={setup(["execute"])} />);
  expect(io.reads[0]).toEqual(["read_warranty_claims", {}, false]);
  expect(container).toBeEmptyDOMElement();
});

it("onglet : liste, fiche en trois zones, envoi au fournisseur", async () => {
  io.results.read_warranty_claims = claims();
  mount(<MaintenanceClaims tenantId="t" setup={setup(["warranty_claim", "export"])} />);
  expect(io.reads[0]).toEqual(["read_warranty_claims", {}, true]);
  expect(screen.queryByTestId("eam-claim-detail")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "RG-2026-0001" }));
  const detail = screen.getByTestId("eam-claim-detail");
  expect(within(detail).getByRole("table", { name: "Lignes de la réclamation RG-2026-0001" })).toBeInTheDocument();
  expect(within(detail).getByTestId("eam-claim-claimed")).toHaveTextContent("350");
  // Brouillon : ni décision ni solde.
  expect(within(detail).queryByRole("button", { name: "Enregistrer la décision" })).toBeNull();
  expect(within(detail).queryByRole("button", { name: "Solder" })).toBeNull();
  fireEvent.click(within(detail).getByRole("button", { name: "Envoyer au fournisseur" }));
  const dialog = screen.getByRole("dialog");
  fireEvent.change(within(dialog).getByLabelText("Référence chez le fournisseur"), { target: { value: " SAV-77 " } });
  fireEvent.click(within(dialog).getByRole("button", { name: "Envoyer au fournisseur" }));
  expect(io.run.mock.calls[0].slice(0, 2)).toEqual(["send_warranty_claim",
    { id: "c1", expected_version: 3, sent_on: "2026-12-23", supplier_ref: "SAV-77" }]);
});

it("décision : montants accordés par ligne ; l'auteur est écarté quand la société exige une deuxième personne", () => {
  io.results.read_warranty_claims = claims({ second_person: true, claims: [claim({ status: "sent", sent_on: "2026-12-12", sent_by: "u2" })] });
  const { unmount } = mount(<MaintenanceClaims tenantId="t" setup={setup(["warranty_claim"])} />);
  fireEvent.click(screen.getByRole("button", { name: "RG-2026-0001" }));
  expect(screen.getByRole("button", { name: "Enregistrer la décision" })).toBeDisabled();
  expect(screen.getByText(/la décision revient à une autre personne/)).toBeInTheDocument();
  unmount();

  io.results.read_warranty_claims = claims({ claims: [claim({ status: "sent", sent_on: "2026-12-12", sent_by: "u2" })] });
  mount(<MaintenanceClaims tenantId="t" setup={setup(["warranty_claim"])} />);
  fireEvent.click(screen.getByRole("button", { name: "RG-2026-0001" }));
  fireEvent.click(screen.getByRole("button", { name: "Enregistrer la décision" }));
  const dialog = screen.getByRole("dialog");
  const save = within(dialog).getByRole("button", { name: "Enregistrer" });
  fireEvent.change(within(dialog).getByLabelText(/Accordé pour « Main-d'œuvre »/), { target: { value: "151" } });
  expect(save).toBeDisabled();
  fireEvent.change(within(dialog).getByLabelText(/Accordé pour « Main-d'œuvre »/), { target: { value: "60" } });
  fireEvent.click(save);
  expect(io.run.mock.calls[0].slice(0, 2)).toEqual(["decide_warranty_claim", { id: "c1", expected_version: 3, decision: "accept",
    decided_on: "2026-12-23", lines: [{ id: "l1", granted_amount: 200 }, { id: "l2", granted_amount: 60 }] }]);
});

it("refus : le motif est obligatoire", () => {
  io.results.read_warranty_claims = claims({ claims: [claim({ status: "sent", sent_on: "2026-12-12", sent_by: "u2" })] });
  mount(<MaintenanceClaims tenantId="t" setup={setup(["warranty_claim"])} />);
  fireEvent.click(screen.getByRole("button", { name: "RG-2026-0001" }));
  fireEvent.click(screen.getByRole("button", { name: "Enregistrer la décision" }));
  const dialog = screen.getByRole("dialog");
  fireEvent.change(within(dialog).getByLabelText("Décision"), { target: { value: "refuse" } });
  const save = within(dialog).getByRole("button", { name: "Enregistrer" });
  expect(save).toBeDisabled();
  expect(within(dialog).getByTestId("eam-claim-issue")).toHaveTextContent("Saisissez le motif du refus.");
  fireEvent.change(within(dialog).getByLabelText("Motif *"), { target: { value: "Usure normale" } });
  fireEvent.click(save);
  expect(io.run.mock.calls[0][1]).toEqual({ id: "c1", expected_version: 3, decision: "refuse", reason: "Usure normale", decided_on: "2026-12-23" });
});

it("ordres sans réclamation : délai restant, et la réclamation part de l'ordre et de sa garantie", () => {
  io.results.read_warranty_claims = claims();
  io.results.read_claim_proposal = { order_id: "o9", order_number: "OTM-2026-0009", order_title: "Roulement", order_status: "in_progress",
    failure_date: "2026-12-15", claim_deadline: "2027-01-14", today: "2026-12-23", claimable: true,
    warranties: [{ id: "w2", kind: "manufacturer", guarantor_name: "Constructeur", coverage: "parts", starts_on: "2026-01-01", ends_on: "2027-06-30",
      contract_ref: null, claim_id: null, lines: [{ kind: "parts", item_id: "i1", description: "ROUL Roulement", quantity: 1, source_amount: 90, claimed_amount: 90 }] }] };
  mount(<MaintenanceClaims tenantId="t" setup={setup(["warranty_claim"])} />);
  const zone = screen.getByTestId("eam-claims-unclaimed");
  expect(zone).toHaveTextContent("OTM-2026-0009");
  expect(zone).toHaveTextContent("encore 22 j");
  fireEvent.click(within(zone).getByRole("button", { name: /Réclamer/ }));
  expect(io.reads.some((r) => r[0] === "read_claim_proposal" && JSON.stringify(r[1]) === JSON.stringify({ order_id: "o9" }))).toBe(true);
  const dialog = screen.getByRole("dialog");
  expect(within(dialog).getByTestId("eam-claim-proposed-total")).toHaveTextContent("90");
  fireEvent.click(within(dialog).getByRole("button", { name: "Créer la réclamation" }));
  expect(io.run.mock.calls[0].slice(0, 2)).toEqual(["save_warranty_claim", { order_id: "o9", warranty_id: "w2", note: null }]);
});

it("ordre : bouton « Réclamer la garantie » seulement si l'ordre s'y prête ; rien à montrer sinon", () => {
  io.results.read_warranty_claims = claims({ claims: [], unclaimed: [] });
  const { unmount } = mount(<MaintenanceClaims tenantId="t" setup={setup(["warranty_claim"])} orderId="o1" orderClaimable />);
  expect(io.reads[0]).toEqual(["read_warranty_claims", { order_id: "o1" }, true]);
  expect(screen.getByTestId("eam-claim-new")).toBeEnabled();
  expect(screen.getByText("Aucune réclamation pour cet ordre.")).toBeInTheDocument();
  unmount();
  const { container } = mount(<MaintenanceClaims tenantId="t" setup={setup(["warranty_claim"])} orderId="o1" />);
  expect(container).toBeEmptyDOMElement();
});

it("lecture seule avec le droit des rapports : aucune action sur la fiche, aucune création", () => {
  io.results.read_warranty_claims = claims({ can_claim: false });
  mount(<MaintenanceClaims tenantId="t" setup={setup(["reports"])} />);
  expect(screen.queryByRole("button", { name: /Réclamer/ })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "RG-2026-0001" }));
  expect(within(screen.getByTestId("eam-claim-detail")).queryByRole("button", { name: "Modifier" })).toBeNull();
});

it("rapport : ordres sous garantie sans réclamation, sans bouton d'action", () => {
  io.results.read_warranty_claims = claims();
  mount(<UnclaimedReport tenantId="t" setup={setup(["reports"])} />);
  expect(screen.getByTestId("eam-claims-unclaimed")).toHaveTextContent("PMP-02");
  expect(screen.queryByRole("button", { name: /Réclamer/ })).toBeNull();
});

it("paramètres : délai vide = aucun délai suivi ; hors limites, l'enregistrement est bloqué", () => {
  mount(<ClaimSettingsCard tenantId="t" setup={setup(["settings"], { warranty_claim_days: 30, warranty_claim_second_person: false })} />);
  const save = screen.getByRole("button", { name: "Enregistrer le délai de réclamation" });
  expect(save).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Délai de réclamation après la panne (jours)"), { target: { value: "0" } });
  expect(save).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Délai de réclamation après la panne (jours)"), { target: { value: "" } });
  fireEvent.click(screen.getByRole("switch"));
  fireEvent.click(save);
  expect(io.run.mock.calls[0].slice(0, 2)).toEqual(["save_settings",
    { warranty_claim_days: null, warranty_claim_second_person: true, expected_version: 4 }]);
});
