import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import InventoryTransactions from "@/pages/InventoryTransactions";

// Radix scrolls its focused option when the profile picker opens via keyboard.
Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: vi.fn() });

const mocks = vi.hoisted(() => ({ tenant: "tenant-a", rpc: vi.fn(), pdf: vi.fn() }));
vi.mock("@/lib/inventory-api", () => ({ invRpc: mocks.rpc }));
vi.mock("@/lib/document-pdf", async (original) => ({ ...await original<typeof import("@/lib/document-pdf")>(), printDocumentPDF: mocks.pdf }));
vi.mock("@/components/PageShell", () => ({ PageShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));
vi.mock("@/components/PageHeader", () => ({ PageHeader: ({ title, actions }: { title: string; actions: React.ReactNode }) => <><h1>{title}</h1>{actions}</> }));
vi.mock("@/components/GuidanceBanner", () => ({ GuidanceBanner: () => null }));
vi.mock("@/components/ExportMenu", () => ({ ExportMenu: () => <button>Exporter</button> }));
vi.mock("@/components/DocumentDetail", () => ({ DocumentPrintButtons: () => <button>Imprimer le bon</button> }));
vi.mock("@/hooks/use-tenant", () => ({ useTenantId: () => ({ data: mocks.tenant }) }));
vi.mock("@/hooks/use-my-access", () => ({ useMyAccess: () => ({ data: { permissions: ["inventory.view"] } }) }));
vi.mock("@/hooks/use-analytics-setup", () => ({ useAnalyticsSetup: () => ({ data: { axes: [], rules: [] } }) }));
vi.mock("@/hooks/use-tenant-currency", () => ({ useTenantInfo: () => ({ data: { currency: "EUR" }, isSuccess: true }) }));
const noItemUnits = vi.hoisted(() => ({ data: [] as unknown[], isPending: false, isSuccess: true, error: null }));
vi.mock("@/hooks/use-item-units", () => ({
  useItemUnits: () => noItemUnits,
  useSaveItemUnits: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/use-stock-batches", async (original) => ({ ...await original<typeof import("@/hooks/use-stock-batches")>(), useTrackedStock: () => ({ tracked: false, batches: [], serials: [] }) }));
vi.mock("@/hooks/use-inventory-data", () => ({
  useAllStockMovements: () => ({ data: [{ id: "one", movement_date: "2026-11-29", movement_type: "receipt", quantity: 2.5, unit_cost: 10.25, total_value: 25.625, item: { code: "A", name: "Farine", unit: "kg" }, warehouse: { code: "WH", name: "Dépôt" } }, {id: "adjustment", movement_date: "2026-11-29", movement_type: "adjustment", quantity: Number("9007199254740993.03"), quantity_exact: "9007199254740993.03",
    unit_cost: Number("9007199254740993.01"), unit_cost_exact: "9007199254740993.01",
    total_value: Number("81129638414606699800083505168393.08"), total_value_exact: "81129638414606699800083505168393.08",
    item: { code: "ADJ", name: "Farine inventoriée", unit: "kg" }, reason: "Motif complet de comptage " + "sans troncature ".repeat(15)}] }),
  useItems: () => ({ data: [], isSuccess: true }), useWarehouses: () => ({ data: [], isSuccess: true }),
  useInventorySettings: () => ({ data: {}, isSuccess: true }), useItemLocations: () => ({ data: [], isSuccess: true }),
  useAdjustmentReasons: () => ({ data: [], isError: false }),
  useCreateStockAdjustment: () => ({ mutate: vi.fn(), isPending: false }), useTransferStock: () => ({ mutate: vi.fn(), isPending: false }),
}));

describe("Droit d'export Stocks", () => {
  it("retire les exports globaux et les bons de sélection pour un lecteur", () => {
    render(<MemoryRouter><InventoryTransactions /></MemoryRouter>);
    expect(screen.queryByRole("button", { name: "Exporter" })).not.toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("checkbox", { name: /Sélectionner le mouvement du/ })[0]);
    expect(screen.queryByRole("button", { name: "Exporter" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Imprimer le bon" })).not.toBeInTheDocument();
  });
});

const equipment = {
  id: "projector", code: "EQ-42", name: "Projecteur", origin: "administrative", condition: "serviceable",
  availability: "available", version: 1, current_custody: null,
};

function renderEquipment(client = new QueryClient()) {
  const view = () => <QueryClientProvider client={client}>
    <MemoryRouter initialEntries={["/inventory/transactions?tab=equipment"]}><InventoryTransactions /></MemoryRouter>
  </QueryClientProvider>;
  const rendered = render(view());
  return () => rendered.rerender(view());
}

describe("registre des équipements", () => {
  beforeEach(() => {
    mocks.tenant = "tenant-a";
    mocks.rpc.mockReset();
    mocks.pdf.mockReset();
    mocks.rpc.mockImplementation(async (_fn, { _data }) => ({
      data: {
        tenant_id: _data.expected_tenant_id,
        permissions: { assign: false, transfer: false, link_asset: false },
        ...(_data.id ? { equipment, events: [] } : { equipment: _data.expected_tenant_id === "tenant-a" ? [equipment] : [] }),
      },
      error: null,
    }));
  });

  it("affiche le détail lecteur sans actions d’écriture et rend le focus au bouton de la ligne", async () => {
    renderEquipment();
    const opener = await screen.findByRole("button", { name: /Projecteur/ });
    expect(screen.queryByRole("button", { name: "Nouvel équipement" })).not.toBeInTheDocument();
    fireEvent.click(opener);
    const drawer = await screen.findByRole("dialog", { name: "Projecteur" });
    expect(within(drawer).queryByRole("button", { name: "Remettre" })).not.toBeInTheDocument();
    expect(within(drawer).queryByRole("button", { name: "Modifier" })).not.toBeInTheDocument();
    fireEvent.click(within(drawer).getByRole("button", { name: "Fermer la fenêtre" }));
    await waitFor(() => expect(opener).toHaveFocus());
  });

  it("ferme le détail et retire les données de la société précédente au changement de société", async () => {
    const refresh = renderEquipment();
    fireEvent.click(await screen.findByRole("button", { name: /Projecteur/ }));
    await screen.findByRole("dialog", { name: "Projecteur" });
    mocks.tenant = "tenant-b";
    refresh();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Projecteur/ })).not.toBeInTheDocument();
    expect(await screen.findByText("Aucun équipement enregistré.")).toBeInTheDocument();
  });

  it("rend le focus après annulation, rejoue une remise incertaine puis imprime son journal figé", async () => {
    const requests: Record<string, unknown>[] = [];
    const holder = { kind: "person", name: "Kadi", profile_id: null };
    const custody = { event_id: "issue", holder, occurred_on: "2026-12-02", due_on: null };
    const issued = { ...equipment, name: "Projecteur renommé", availability: "assigned", current_custody: custody, version: 2 };
    const snapshot = { ...equipment, name: "Projecteur à la remise" };
    const history = { id: "issue", action: "handover", company_name: "Société de garde", actor_name: "Magasinier",
      occurred_on: "2026-12-02", holder, condition: "serviceable", equipment_snapshot: snapshot };
    mocks.rpc.mockImplementation(async (_fn, { _action, _data }) => {
      const metadata = { tenant_id: _data.expected_tenant_id, today: "2026-12-02",
        permissions: { assign: true, transfer: true, link_asset: false } };
      if (_action === "handover") {
        requests.push(_data);
        if (requests.length === 1) return { data: null, error: { message: "Connexion interrompue" } };
        return { data: { ...metadata, equipment: issued, event: history }, error: null };
      }
      const current = requests.length === 2 ? issued : equipment;
      if (_data.options) return { data: { ...metadata, options: { items: [], assets: [], people: [], warehouses: [] } }, error: null };
      if (_data.id) return { data: { ...metadata, equipment: current, events: requests.length === 2 ? [history] : [] }, error: null };
      return { data: { ...metadata, equipment: [current] }, error: null };
    });

    renderEquipment();
    fireEvent.click(await screen.findByRole("button", { name: /Projecteur/ }));
    const opener = await screen.findByRole("button", { name: "Remettre" });
    fireEvent.click(opener);
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Remettre" })).getByRole("button", { name: "Annuler" }));
    await waitFor(() => expect(opener).toHaveFocus());
    fireEvent.click(opener);
    const dialog = within(await screen.findByRole("dialog", { name: "Remettre" }));
    await waitFor(() => expect(dialog.getByRole("button", { name: "Enregistrer" })).toBeEnabled());
    fireEvent.change(dialog.getByLabelText("Nom de la personne ou du service"), { target: { value: "Kadi" } });
    fireEvent.change(dialog.getByLabelText("Lieu"), { target: { value: "Salle A" } });
    fireEvent.change(dialog.getByLabelText("Motif"), { target: { value: "Formation" } });
    fireEvent.click(dialog.getByRole("button", { name: "Enregistrer" }));
    await dialog.findByText(/Le résultat est incertain/);
    fireEvent.click(dialog.getByRole("button", { name: "Réessayer" }));
    const updated = within(await screen.findByRole("dialog", { name: "Projecteur renommé" }));
    fireEvent.click(updated.getByRole("button", { name: "Télécharger le bon PDF" }));
    expect(requests[1]).toEqual(requests[0]);
    expect(requests[0]).toMatchObject({ expected_tenant_id: "tenant-a", id: "projector", expected_version: 1,
      holder_name: "Kadi", request_id: expect.any(String), occurred_on: "2026-12-02", reason: "Formation" });
    expect(mocks.pdf).toHaveBeenCalledWith(expect.objectContaining({
      title: "Bon de remise", company: { name: "Société de garde" },
      header: expect.arrayContaining([["Détenteur", "Kadi · Personne"]]),
      rows: expect.arrayContaining([["Désignation", "Projecteur à la remise"]]),
    }));
  });

  it("recharge la fiche et la liste encore fraîches avant une nouvelle saisie après un conflit", async () => {
    const requests: Record<string, unknown>[] = [];
    const reads: string[] = [];
    const metadata = { tenant_id: "tenant-a", today: "2026-12-02", permissions: { assign: true, transfer: true, link_asset: false } };
    const client = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000 } } });
    client.setQueryData(["inventory-equipment", "tenant-a", "list"], { ...metadata, equipment: [equipment] });
    client.setQueryData(["inventory-equipment", "tenant-a", "detail", equipment.id], { ...metadata, equipment, events: [] });
    const newer = { ...equipment, name: "Projecteur actualisé", version: 2 };
    mocks.rpc.mockImplementation(async (_fn, { _action, _data }) => {
      if (_action === "save") {
        requests.push(_data);
        if (requests.length === 1) return { data: null, error: { code: "55000", message: "Cet équipement a changé. Rechargez sa fiche" } };
        return { data: { ...metadata, equipment: { ...newer, version: 3 }, event: { transfer_id: null } }, error: null };
      }
      reads.push(_data.id ? "detail" : "list");
      return { data: { ...metadata, ...(_data.id ? { equipment: newer, events: [] } : { equipment: [newer] }) }, error: null };
    });

    renderEquipment(client);
    fireEvent.click(await screen.findByRole("button", { name: /Projecteur/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Modifier" }));
    const first = within(await screen.findByRole("dialog", { name: "Modifier" }));
    fireEvent.change(first.getByLabelText("Désignation"), { target: { value: "Premier essai" } });
    fireEvent.click(first.getByRole("button", { name: "Enregistrer" }));
    await first.findByText("Cet équipement a changé. Rechargez sa fiche");
    expect(reads).toEqual([]);
    expect(first.queryByRole("button", { name: "Enregistrer" })).not.toBeInTheDocument();
    expect(first.queryByText(/Le résultat est incertain/)).not.toBeInTheDocument();
    fireEvent.click(first.getByRole("button", { name: "Recharger la fiche" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Modifier" })).not.toBeInTheDocument());
    expect(await screen.findByRole("dialog", { name: "Projecteur actualisé" })).toBeInTheDocument();
    expect(reads).toEqual(expect.arrayContaining(["list", "detail"]));
    expect(requests).toHaveLength(1);

    fireEvent.click(screen.getByRole("button", { name: "Modifier" }));
    const reopened = within(await screen.findByRole("dialog", { name: "Modifier" }));
    expect(reopened.getByLabelText("Désignation")).toHaveValue("Projecteur actualisé");
    fireEvent.change(reopened.getByLabelText("Désignation"), { target: { value: "Deuxième essai" } });
    fireEvent.click(reopened.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(requests).toHaveLength(2));
    expect(requests[0]).toMatchObject({ expected_version: 1, name: "Premier essai" });
    expect(requests[1]).toMatchObject({ expected_version: 2, name: "Deuxième essai" });
    expect(requests[1].request_id).not.toBe(requests[0].request_id);
  });

  it("verrouille le nom du compte lié et accepte un autre nom après avoir retiré le lien", async () => {
    const requests: Record<string, unknown>[] = [];
    const metadata = { tenant_id: "tenant-a", today: "2026-12-02", permissions: { assign: true, transfer: true, link_asset: false } };
    mocks.rpc.mockImplementation(async (_fn, { _action, _data }) => {
      if (_action === "handover") {
        requests.push(_data);
        return { data: { ...metadata, equipment, event: { transfer_id: null } }, error: null };
      }
      if (_data.options) {
        return { data: { ...metadata, options: { items: [], warehouses: [], assets: [], people: [{ id: "alice", name: "Alice" }] } }, error: null };
      }
      return { data: { ...metadata, ...(_data.id ? { equipment, events: [] } : { equipment: [equipment] }) }, error: null };
    });

    renderEquipment();
    fireEvent.click(await screen.findByRole("button", { name: /Projecteur/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Remettre" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Remettre" }));
    const select = await dialog.findByRole("combobox", { name: "Compte société associé (facultatif)" });
    fireEvent.keyDown(select, { key: "Enter" });
    fireEvent.click(await screen.findByRole("option", { name: "Alice" }));
    const name = dialog.getByLabelText("Nom de la personne ou du service");
    expect(name).toHaveValue("Alice");
    expect(name).toHaveAttribute("readonly");

    fireEvent.keyDown(select, { key: "Enter" });
    fireEvent.click(await screen.findByRole("option", { name: "Sans compte associé" }));
    expect(name).not.toHaveAttribute("readonly");
    fireEvent.change(name, { target: { value: "Bob" } });
    fireEvent.change(dialog.getByLabelText("Lieu"), { target: { value: "Salle A" } });
    fireEvent.change(dialog.getByLabelText("Motif"), { target: { value: "Formation" } });
    fireEvent.click(dialog.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0]).toMatchObject({ holder_kind: "person", holder_name: "Bob", holder_profile_id: null });
  });
});

it("ouvre un ajustement en consultation, affiche le motif complet et rend le focus", async () => {
  render(<MemoryRouter initialEntries={["/inventory/transactions?tab=adjustments"]}><InventoryTransactions /></MemoryRouter>);
  const opener = screen.getByRole("button", { name: /ADJ/ });
  fireEvent.click(screen.getByTestId("stock-movement-row"));
  const drawer = within(await screen.findByRole("dialog", { name: "Farine inventoriée" }));
  expect(drawer.getByText("9007199254740993.03 kg")).toBeInTheDocument();
  expect(drawer.getByText("9007199254740993.01 EUR")).toBeInTheDocument();
  expect(drawer.getByText("81129638414606699800083505168393.08 EUR")).toBeInTheDocument();
  expect(drawer.getByText(/Motif complet de comptage/)).toHaveTextContent(("sans troncature ".repeat(15)).trim());
  expect(drawer.queryByRole("button", { name: /Modifier|Supprimer|Exporter/ })).not.toBeInTheDocument();
  fireEvent.click(drawer.getByRole("button", { name: "Fermer la fenêtre" }));
  await waitFor(() => expect(opener).toHaveFocus());
});

it("conserve la saisie d’un retour refusé quand la version rechargée est inchangée", async () => {
  const stock = { ...equipment, origin: "stock", warehouse_id: "park", park_id: "park", availability: "assigned",
    current_custody: { event_id: "issue", holder: { kind: "person", name: "Kadi", profile_id: null } } };
  const metadata = { tenant_id: "tenant-a", today: "2026-12-02", permissions: { assign: true, transfer: true, link_asset: false } };
  mocks.tenant = "tenant-a";
  mocks.rpc.mockImplementation(async (_fn, { _action, _data }) => {
    if (_action === "return") return { data: null, error: { code: "55000", message: "Dépôt gelé par une campagne d’inventaire" } };
    if (_data.options) return { error: null, data: { ...metadata, options: { items: [], assets: [], people: [],
      warehouses: [{ id: "one", code: "D1", name: "Réserve", purpose: "stock" }] } } };
    return { error: null, data: { ...metadata, ...(_data.id ? { equipment: stock, events: [] } : { equipment: [stock] }) } };
  });
  renderEquipment();
  fireEvent.click(await screen.findByRole("button", { name: /Projecteur/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Restituer" }));
  const drawer = within(await screen.findByRole("dialog", { name: "Restituer" }));
  const select = await drawer.findByRole("combobox", { name: /Dépôt de restitution/ });
  fireEvent.keyDown(select, { key: "Enter" });
  fireEvent.click(await screen.findByRole("option", { name: /D1/ }));
  fireEvent.change(drawer.getByLabelText("Lieu"), { target: { value: "Salle A" } });
  fireEvent.change(drawer.getByLabelText("Motif"), { target: { value: "Retour formation" } });
  fireEvent.click(drawer.getByRole("button", { name: "Enregistrer" }));
  await drawer.findByText(/Dépôt gelé/);
  fireEvent.click(drawer.getByRole("button", { name: "Recharger la fiche" }));
  await waitFor(() => expect(drawer.getByRole("button", { name: "Enregistrer" })).toBeEnabled());
  expect(drawer.getByLabelText("Motif")).toHaveValue("Retour formation");
});


