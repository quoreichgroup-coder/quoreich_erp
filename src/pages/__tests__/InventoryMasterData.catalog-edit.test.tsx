import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import InventoryMasterData from "@/pages/InventoryMasterData";
import { ModuleAccessGate } from "@/components/ModuleAccessGate";

const { mutate, exportTable, scope } = vi.hoisted(() => ({
  mutate: vi.fn(), exportTable: vi.fn(),
  scope: { tenant: "a", modules: ["Inventory"], permissions: { manage: true, export: true }, extraRows: 0, reads: vi.fn() },
}));
vi.mock("@/components/PageShell", () => ({ PageShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));
vi.mock("@/components/PageHeader", () => ({ PageHeader: ({ actions }: { actions?: React.ReactNode }) => <div>{actions}</div> }));
vi.mock("@/components/Breadcrumb", () => ({ Breadcrumb: () => null }));
vi.mock("@/components/AccountSets", () => ({ AccountSetSelect: () => null }));
vi.mock("@/hooks/use-account-sets", () => ({ useAccountSets: () => ({ data: [{ id: "set-elec", code: "JE", name: "Jeu électrique", is_active: true }] }) }));
vi.mock("@/hooks/use-tenant-currency", () => ({ useTenantInfo: () => ({ data: { currency: "XOF" } }) }));
vi.mock("@/components/Replenishment", () => ({ ReplenishmentRulesPanel: () => null }));
vi.mock("@/hooks/use-my-access", () => ({ useMyAccess: () => ({ isSuccess: true, data: { roles: [], permissions: ["inventory.view"] } }) }));
vi.mock("@/hooks/use-active-modules", () => ({ useActiveModules: () => ({ isSuccess: true, data: scope.modules }) }));
vi.mock("@/lib/table-export", () => ({ exportTable }));
vi.mock("@/hooks/use-inventory-catalog", () => ({
  useInventoryCatalogue: () => ({ isSuccess: true, data: {
    categories: [{ id: "elec", code: "EL", name: "Électricité", active: true, default_unit_id: "unit-kg",
      default_item_type: "stock", series_id: "series-general", default_warehouse_id: "depot", account_set_id: "set-elec" }],
    series: [{ id: "series-general", code: "GENERAL", name: "Numérotation générale", active: true, is_default: true }],
    units: [{ id: "unit-kg", code: "kg", name: "Kilogramme", active: true }],
    permissions: { "inventory.manage_catalog": scope.permissions.manage, "inventory.export": scope.permissions.export, "inventory.manage_prices": true, "inventory.settings": true },
  } }),
  useCatalogueMutation: () => ({ mutate, reset: vi.fn() }),
}));
const noItemUnits = vi.hoisted(() => ({ data: [] as unknown[], isPending: false, isSuccess: true, error: null }));
const noRules = vi.hoisted(() => ({ data: [], isSuccess: true }));
vi.mock("@/hooks/use-replenishment", () => ({ useReplenishmentRules: () => noRules }));
vi.mock("@/hooks/use-item-units", () => ({
  useItemUnits: () => noItemUnits,
  useSaveItemUnits: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/use-inventory-data", () => ({
  useItemAbcClasses: () => ({ data: { configured: false, classes: [] }, isSuccess: true }),
  useInventoryItemCatalog: () => {
    scope.reads();
    return { data: scope.tenant === "a" ? [
      { id: "article", code: "ART-1", name: "Original", unit: "kg", selling_price: Number("9007199254740993.01"),
        selling_price_exact: "9007199254740993.01", unit_cost: 6.2, item_type: "stock",
        quantity_on_hand: Number("9007199254740993.03"), quantity_on_hand_exact: "9007199254740993.03",
        average_cost: 1.5, average_cost_exact: "1.50" },
      { id: "article2", code: "ART-2", name: "=Hyperlink()", unit: "mW", selling_price: 0, sales_price_currency: "EUR" },
      ...Array.from({ length: scope.extraRows }, (_, index) => ({ id: `extra-${index}`, code: `EX-${index}`, name: `Supplément ${index}`, selling_price: 0 })),
    ] : [], isSuccess: true };
  },
  useWarehouses: () => ({ data: [{ id: "depot", code: "WH-1", name: "Réserve", purpose: "stock", status: "active" }], isSuccess: true }),
  useStockValuation: () => ({ isSuccess: true, data: [{
    item_id: "article", warehouse_id: "depot", warehouse_code: "WH-1", warehouse_name: "Réserve", unit: "kg",
    quantity_on_hand: Number("9007199254740993.03"), quantity_on_hand_exact: "9007199254740993.03",
    average_cost: Number("9007199254740993.01"), average_cost_exact: "9007199254740993.01",
    stock_value: Number("81129638414606699800083505168393.08"), stock_value_exact: "81129638414606699800083505168393.08",
  }] }),
  useCreateWarehouse: () => ({}), useUpdateWarehouse: () => ({}),
}));
vi.mock("@/hooks/use-tenant", () => ({ useTenantId: () => ({ data: scope.tenant }) }));

beforeEach(() => {
  scope.tenant = "a";
  scope.modules = ["Inventory"];
  scope.extraRows = 0;
  scope.permissions = { manage: true, export: true };
  mutate.mockReset();
  scope.reads.mockReset();
  exportTable.mockReset();
});

it("consulte sans mutation et envoie seulement le libellé modifié par le gestionnaire", () => {
  render(<MemoryRouter><InventoryMasterData /></MemoryRouter>);
  fireEvent.click(screen.getAllByTestId("item-row")[0]);
  expect(mutate).not.toHaveBeenCalled();
  fireEvent.click(within(screen.getByRole("dialog", { name: "Original" })).getByRole("button", { name: "Modifier" }));
  fireEvent.change(screen.getByLabelText("Libellé"), { target: { value: "Renommé" } });
  fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
  expect(mutate).toHaveBeenCalledWith({ action: "save_item", data: { id: "article", name: "Renommé" } }, expect.any(Object));
});

it("ouvre le dépôt pour un lecteur et rend le focus au code", async () => {
  scope.permissions = { manage: false, export: false };
  render(<MemoryRouter initialEntries={["/inventory/master-data?tab=warehouses"]}><InventoryMasterData /></MemoryRouter>);
  const opener = screen.getByRole("button", { name: /WH-1/ });
  fireEvent.click(screen.getByTestId("warehouse-row"));
  const drawer = within(await screen.findByRole("dialog", { name: "Réserve" }));
  expect(drawer.queryByRole("button", { name: "Modifier" })).not.toBeInTheDocument();
  fireEvent.click(drawer.getByRole("button", { name: "Fermer la fenêtre" }));
  await waitFor(() => expect(opener).toHaveFocus());
});

it("distingue le filtre de la sélection, protège les cellules CSV et efface la sélection au nouveau filtre", () => {
  render(<MemoryRouter><InventoryMasterData /></MemoryRouter>);
  fireEvent.click(screen.getByRole("checkbox", { name: "Sélectionner l’article ART-1" }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Exporter la sélection en CSV" }));
  expect(exportTable.mock.calls[0][1]).toEqual([expect.objectContaining({ code: "ART-1", sale: "", historicalSale: "9007199254740993.01", value: "13510798882111489.55" })]);
  fireEvent.click(screen.getByRole("button", { name: "Exporter le filtre en CSV" }));
  expect(exportTable.mock.calls[1][1]).toHaveLength(2);
  expect(exportTable.mock.calls[1][1][1]).toMatchObject({ code: "ART-2", name: "'=Hyperlink()", sale: "0", salesCurrency: "EUR", historicalSale: "" });
  fireEvent.change(screen.getByRole("textbox", { name: /Code, libellé, catégorie/ }), { target: { value: "Hyperlink" } });
  expect(screen.queryByRole("button", { name: "Modifier la sélection" })).not.toBeInTheDocument();
  expect(mutate).not.toHaveBeenCalled();
});

it("confirme précisément le lot visible et ferme la sélection et le panneau au changement de société", () => {
  const view = () => <MemoryRouter><InventoryMasterData /></MemoryRouter>;
  const rendered = render(view());
  fireEvent.click(screen.getByRole("checkbox", { name: "Sélectionner l’article ART-1" }));
  fireEvent.click(screen.getByRole("button", { name: "Modifier la sélection" }));
  const preview = within(screen.getByRole("dialog", { name: "Modifier la sélection" }));
  expect(preview.getByRole("list", { name: "Articles sélectionnés" })).toHaveTextContent("ART-1 · Original");
  expect(preview.getByRole("list", { name: "Articles sélectionnés" })).not.toHaveTextContent("ART-2");
  fireEvent.change(preview.getByLabelText("Modification"), { target: { value: "archive" } });
  expect(preview.getByRole("button", { name: "Appliquer" })).toBeDisabled();
  fireEvent.click(preview.getByLabelText("Confirmer la sélection affichée"));
  fireEvent.click(preview.getByRole("button", { name: "Appliquer" }));
  expect(mutate).toHaveBeenCalledWith({ action: "bulk_items", data: { ids: ["article"], changes: { status: "inactive" } } }, expect.any(Object));
  scope.tenant = "b";
  rendered.rerender(view());
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /ART-1/ })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Modifier la sélection" })).not.toBeInTheDocument();
});

it("ne lance aucune lecture sur une route dont le module est désactivé", () => {
  scope.modules = [];
  render(<MemoryRouter initialEntries={["/inventory/master-data"]}><ModuleAccessGate><InventoryMasterData /></ModuleAccessGate></MemoryRouter>);
  expect(scope.reads).not.toHaveBeenCalled();
  expect(screen.getByText(/module.*n’est pas activé/i)).toBeInTheDocument();
});


function CurrentQuery() {
  return <output data-testid="route-query">{useLocation().search}</output>;
}

it.each([
  ["?item=article&context=entry", "Original"],
  ["?tab=warehouses&depot=depot&context=entry", "Réserve"],
])("efface le lien de fiche à la transition de société (%s)", async (search, record) => {
  const view = () => <MemoryRouter initialEntries={[`/inventory/master-data${search}`]}>
    <InventoryMasterData /><CurrentQuery />
  </MemoryRouter>;
  const rendered = render(view());
  expect(screen.getByRole("dialog", { name: record })).toBeInTheDocument();
  scope.tenant = "b";
  rendered.rerender(view());
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  await waitFor(() => expect(screen.getByTestId("route-query")).not.toHaveTextContent(/(?:item|depot)=/));
  expect(screen.getByTestId("route-query")).toHaveTextContent("context=entry");
});

it("restaure le focus local en quittant une fiche ouverte sans bouton", async () => {
  render(<MemoryRouter initialEntries={["/inventory/master-data?item=article"]}><InventoryMasterData /></MemoryRouter>);
  fireEvent.click(within(screen.getByRole("dialog", { name: "Original" })).getByRole("button", { name: "Fermer la fenêtre" }));
  await waitFor(() => expect(screen.getByRole("tab", { name: /^Articles/ })).toHaveFocus());
});

it("affiche les valeurs exactes de la position même si les nombres JSON perdent des décimales", () => {
  render(<MemoryRouter initialEntries={["/inventory/master-data?item=article"]}><InventoryMasterData /></MemoryRouter>);
  const position = within(screen.getByRole("table", { name: "Position de stock" }));
  expect(position.getByText("9007199254740993.03 kg")).toBeInTheDocument();
  expect(position.getByText("9007199254740993.01 XOF")).toBeInTheDocument();
  expect(position.getByText("81129638414606699800083505168393.08 XOF")).toBeInTheDocument();
});

it("annonce les états de page vide, mixte et pleine en conservant les deux pages sélectionnées", () => {
  scope.extraRows = 16;
  render(<MemoryRouter><InventoryMasterData /></MemoryRouter>);
  const selectPage = () => screen.getByRole("checkbox", { name: "Sélectionner les articles de la page" });
  fireEvent.click(screen.getByRole("checkbox", { name: "Sélectionner l’article ART-1" }));
  expect(selectPage()).toBePartiallyChecked();
  expect(screen.getByText("Sélection partielle sur cette page")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Page suivante" }));
  expect(selectPage()).not.toBePartiallyChecked();
  expect(selectPage()).not.toBeChecked();
  expect(screen.queryByText("Sélection partielle sur cette page")).not.toBeInTheDocument();
  fireEvent.click(selectPage());
  expect(selectPage()).toBeChecked();
  expect(screen.getByTestId("bulk-bar")).toHaveTextContent("4 sélectionnée(s)");
  fireEvent.click(screen.getByRole("button", { name: "Page précédente" }));
  expect(selectPage()).toBePartiallyChecked();
  fireEvent.click(screen.getByRole("button", { name: "Modifier la sélection" }));
  const preview = screen.getByRole("list", { name: "Articles sélectionnés" });
  expect(preview).toHaveTextContent("ART-1");
  expect(preview).toHaveTextContent("EX-15");
});

it("annonce les cinq valeurs de catégorie, y compris le jeu de comptes, avant l’application", () => {
  render(<MemoryRouter><InventoryMasterData /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "Nouvel article" }));
  const form = within(screen.getByRole("dialog", { name: "Nouvel article" }));
  fireEvent.change(form.getByLabelText("Catégorie"), { target: { value: "elec" } });
  const defaults = within(form.getByRole("region", { name: "Valeurs de la catégorie" }));
  for (const value of ["kg · Kilogramme", "Stocké", "GENERAL · Numérotation générale", "WH-1 · Réserve", "JE · Jeu électrique"]) {
    expect(defaults.getByText(value)).toBeInTheDocument();
  }
  expect(form.getByLabelText("Unité")).toHaveValue("");
  fireEvent.click(form.getByRole("button", { name: "Appliquer les valeurs de la catégorie" }));
  expect(form.getByLabelText("Unité")).toHaveValue("unit-kg");
  fireEvent.change(form.getByLabelText("Libellé"), { target: { value: "Composant" } });
  fireEvent.click(form.getByRole("button", { name: "Enregistrer" }));
  expect(mutate).toHaveBeenCalledWith({ action: "save_item", data: {
    name: "Composant", category_id: "elec", unit_id: "unit-kg", item_type: "stock", series_id: "series-general",
    default_warehouse_id: "depot", account_set_id: "set-elec",
  } }, expect.any(Object));
});

it("distingue le zéro historique sans devise du zéro explicitement confirmé", () => {
  scope.extraRows = 1;
  render(<MemoryRouter><InventoryMasterData /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "Exporter le filtre en CSV" }));
  expect(exportTable.mock.calls[0][1]).toEqual([
    expect.objectContaining({ code: "ART-1", sale: "", historicalSale: "9007199254740993.01", saleState: "Prix ou devise non confirmé" }),
    expect.objectContaining({ code: "ART-2", sale: "0", historicalSale: "", salesCurrency: "EUR", saleState: "Prix confirmé" }),
    expect.objectContaining({ code: "EX-0", sale: "", historicalSale: "", salesCurrency: "", saleState: "Prix ou devise non confirmé" }),
  ]);
});

it("previews the exact before/after price and sends both amount and currency", () => {
  render(<MemoryRouter><InventoryMasterData /></MemoryRouter>);
  fireEvent.click(screen.getByRole("checkbox", { name: "Sélectionner l’article ART-1" }));
  fireEvent.click(screen.getByRole("button", { name: "Modifier la sélection" }));
  fireEvent.change(screen.getByLabelText("Modification"), { target: { value: "salePrice" } });
  const form = within(screen.getByRole("dialog"));
  fireEvent.change(form.getByRole("textbox", { name: /Prix de vente/ }), { target: { value: "9007199254740992,01" } });
  fireEvent.change(form.getByRole("textbox", { name: /Devise/ }), { target: { value: "EUR" } });
  expect(form.getByRole("list")).toHaveTextContent("9007199254740993.01");
  expect(form.getByRole("list")).toHaveTextContent("9007199254740992.01 EUR");
  fireEvent.click(form.getByLabelText("Confirmer la sélection affichée"));
  fireEvent.click(form.getByRole("button", { name: "Appliquer" }));
  expect(mutate).toHaveBeenCalledWith({ action: "bulk_items", data: {
    ids: ["article"], changes: { selling_price: "9007199254740992.01", sales_price_currency: "EUR" },
  } }, expect.any(Object));
});

it("retains the article draft after quick reference entry and defaults new sale currency from the company", async () => {
  render(<MemoryRouter><InventoryMasterData /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "Nouvel article" }));
  const form = within(screen.getByRole("dialog", { name: "Nouvel article" }));
  fireEvent.change(form.getByLabelText("Libellé"), { target: { value: "Article en cours" } });
  fireEvent.change(form.getByRole("textbox", { name: /Prix de vente/ }), { target: { value: "3.25" } });
  expect(form.getByRole("textbox", { name: /Devise/ })).toHaveValue("XOF");
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  const quick = form.getByRole("button", { name: /Unité/i });
  fireEvent.click(quick);
  const reference = within(screen.getByRole("dialog", { name: quick.textContent! }));
  fireEvent.click(reference.getByRole("button", { name: "Annuler" }));
  await waitFor(() => expect(quick).toHaveFocus());
  expect(form.getByLabelText("Libellé")).toHaveValue("Article en cours");
});

it("navigates to a permitted stock position and returns to the filtered list", async () => {
  render(<MemoryRouter><InventoryMasterData /></MemoryRouter>);
  fireEvent.change(screen.getByRole("textbox", { name: /Code, libellé, catégorie/ }), { target: { value: "Original" } });
  fireEvent.click(screen.getByTestId("item-row"));
  const link = within(screen.getByRole("dialog")).getByRole("link", { name: /WH-1/ });
  fireEvent.click(link);
  fireEvent.click(within(screen.getByRole("dialog", { name: "Réserve" })).getByRole("button", { name: "Retour à la liste filtrée" }));
  expect(screen.getAllByTestId("item-row")).toHaveLength(1);
  expect(screen.getByRole("textbox", { name: /Code, libellé, catégorie/ })).toHaveValue("Original");
});
