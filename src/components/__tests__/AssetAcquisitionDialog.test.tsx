import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AssetAcquisitionCancellation, AssetAcquisitionDialog } from "@/components/AssetAcquisitionDialog";

const mocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock("@/api/client", () => ({
  isApiEnabled: () => true,
  apiGet: mocks.get,
  apiPost: mocks.post,
}));
vi.mock("@/hooks/use-tenant", () => ({ useTenantId: () => ({ data: "tenant-a" }) }));

const line = {
  line_id: "line-1", invoice_id: "invoice-1", invoice_number: "FF-50", invoice_date: "2026-11-18",
  supplier_name: "Atelier de Koulouba", line_no: 1, description: "Équipement de bureau",
  quantity: 2, account_id: "asset-account", account_code: "2441", acquisition_cost: 54000, currency: "XOF",
};

function renderWithQueries(component: React.ReactNode) {
  const client = new QueryClient();
  render(<QueryClientProvider client={client}>{component}</QueryClientProvider>);
}

beforeEach(() => {
  mocks.get.mockReset().mockImplementation((path: string) => {
    if (path === "/api/v1/assets/acquisition-sources") return Promise.resolve([line]);
    if (path === "/api/v1/assets/categories") return Promise.resolve([
      { id: "cat-1", name: "Matériel", depreciation_method: "straight_line", useful_life_years: 5, gl_asset_account_id: "asset-account" },
      { id: "cat-2", name: "Mobilier", depreciation_method: "declining_balance", useful_life_years: 4, gl_asset_account_id: "other-account" },
    ]);
    return Promise.reject(new Error("Requête inattendue"));
  });
  mocks.post.mockReset().mockResolvedValue({ id: "asset-1", asset_code: "IMM-000001" });
});

describe("Acquisition d'une immobilisation depuis une facture", () => {
  it("conserve les décimales enregistrées dans le coût proposé, même pour XOF", async () => {
    const previous = mocks.get.getMockImplementation()!;
    mocks.get.mockImplementation((path: string) => path === "/api/v1/assets/acquisition-sources"
      ? Promise.resolve([{ ...line, acquisition_cost: 54000.25 }]) : previous(path));
    renderWithQueries(<AssetAcquisitionDialog />);
    fireEvent.click(screen.getByRole("button", { name: "Depuis une facture fournisseur" }));
    const source = await screen.findByLabelText("Ligne de facture");
    await screen.findByRole("option", { name: /FF-50.*Atelier/ });
    fireEvent.change(source, { target: { value: "line-1" } });
    expect(screen.getByText(/54\s*000,25\s*XOF/)).toBeInTheDocument();
  });
  it("affiche les données de la ligne, présélectionne la catégorie compatible et transmet seulement les choix", async () => {
    renderWithQueries(<AssetAcquisitionDialog />);
    const trigger = screen.getByRole("button", { name: "Depuis une facture fournisseur" });
    trigger.focus();
    fireEvent.click(trigger);
    const dialog = screen.getByRole("dialog");
    const source = await within(dialog).findByLabelText("Ligne de facture");
    await within(dialog).findByRole("option", { name: /FF-50.*Atelier de Koulouba.*Équipement de bureau/ });
    fireEvent.change(source, { target: { value: "line-1" } });

    expect(await within(dialog).findByLabelText("Catégorie")).toHaveValue("cat-1");
    expect(within(dialog).queryByRole("option", { name: "Mobilier" })).toBeNull();
    expect(within(dialog).getByText(/54\s*000\s*XOF/)).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Date de mise en service")).toHaveValue("2026-11-18");
    expect(within(dialog).queryByLabelText("Code")).toBeNull();
    // Deux unités entières : une fiche par unité est proposée par défaut, l'utilisateur peut garder une seule fiche.
    expect(within(dialog).getByRole("radio", { name: /Une immobilisation par unité/ })).toBeChecked();
    expect(within(dialog).getByRole("button", { name: "Créer 2 immobilisations" })).toBeEnabled();
    fireEvent.click(within(dialog).getByRole("radio", { name: "Une seule immobilisation pour la ligne" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Créer l’immobilisation" }));

    await waitFor(() => expect(mocks.post).toHaveBeenCalledWith(
      "/api/v1/assets/actions/create_asset_from_ap_line",
      { _line: "line-1", _category: "cat-1", _in_service_date: "2026-11-18", _per_unit: false },
    ));
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it("crée une fiche par unité par défaut et signale le reclassement d’une réception avec FNP", async () => {
    const previous = mocks.get.getMockImplementation()!;
    mocks.get.mockImplementation((path: string) => path === "/api/v1/assets/acquisition-sources"
      ? Promise.resolve([{ ...line, grni_cleared: 54000 }]) : previous(path));
    mocks.post.mockResolvedValue({ id: "asset-1", asset_code: "IMM-000001",
      assets: [{ id: "asset-1", asset_code: "IMM-000001" }, { id: "asset-2", asset_code: "IMM-000002" }] });
    renderWithQueries(<AssetAcquisitionDialog />);
    fireEvent.click(screen.getByRole("button", { name: "Depuis une facture fournisseur" }));
    const source = await screen.findByLabelText("Ligne de facture");
    await screen.findByRole("option", { name: /FF-50.*Atelier/ });
    fireEvent.change(source, { target: { value: "line-1" } });
    expect(screen.getByText(/seront reclassés sur le compte 2441/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Créer 2 immobilisations" }));
    await waitFor(() => expect(mocks.post).toHaveBeenCalledWith(
      "/api/v1/assets/actions/create_asset_from_ap_line",
      { _line: "line-1", _category: "cat-1", _in_service_date: "2026-11-18", _per_unit: true },
    ));
  });

  it("affiche l’échec de lecture et permet une relance explicite", async () => {
    const fetch = mocks.get.getMockImplementation()!;
    let firstSourceRequest = true;
    mocks.get.mockImplementation((path: string) => {
      if (path === "/api/v1/assets/acquisition-sources" && firstSourceRequest) {
        firstSourceRequest = false;
        return Promise.reject(new Error("Factures momentanément indisponibles"));
      }
      return fetch(path);
    });
    renderWithQueries(<AssetAcquisitionDialog />);
    fireEvent.click(screen.getByRole("button", { name: "Depuis une facture fournisseur" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Factures momentanément indisponibles");
    expect(mocks.get.mock.calls.filter(([url]) => url.endsWith("/acquisition-sources"))).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Réessayer" }));
    expect(await screen.findByLabelText("Ligne de facture")).toBeInTheDocument();
  });

  it("exige un motif avant de demander le retrait d’une création liée", async () => {
    const onDone = vi.fn();
    renderWithQueries(<AssetAcquisitionCancellation asset={{ id: "asset-1", source_ap_invoice_line_id: "line-1" }} onDone={onDone} />);
    fireEvent.click(screen.getByRole("button", { name: "Annuler la création depuis la facture" }));
    const confirm = screen.getByRole("button", { name: "Confirmer l’annulation" });
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Motif"), { target: { value: "  Doublon de saisie  " } });
    fireEvent.click(confirm);
    await waitFor(() => expect(mocks.post).toHaveBeenCalledWith(
      "/api/v1/assets/actions/cancel_asset_acquisition", { _asset: "asset-1", _reason: "Doublon de saisie" },
    ));
    expect(onDone).toHaveBeenCalled();
  });
});
