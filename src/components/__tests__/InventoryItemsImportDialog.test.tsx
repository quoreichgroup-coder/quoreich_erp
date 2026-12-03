import { useRef, useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { InventoryItemsImportDialog } from "@/components/InventoryItemsImportDialog";

const mocks = vi.hoisted(() => ({
  tenant: "tenant-a",
  company: null as null | { name: string; currency: string },
  companyLoading: false,
  permissions: ["inventory.import", "inventory.manage_catalog"],
  rpc: vi.fn(),
}));
vi.mock("@/hooks/use-tenant", () => ({ useTenantId: () => ({ data: mocks.tenant }) }));
vi.mock("@/hooks/use-tenant-currency", () => ({
  useTenantInfo: () => ({ data: mocks.company, isPending: mocks.companyLoading, refetch: vi.fn() }),
}));
vi.mock("@/hooks/use-my-access", () => ({ useMyAccess: () => ({ data: { permissions: mocks.permissions } }) }));
vi.mock("@/hooks/use-active-modules", () => ({ useActiveModules: () => ({ data: ["Inventory"] }) }));
vi.mock("@/lib/inventory-api", () => ({ invRpc: mocks.rpc }));

function Harness() {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  return <>
    <button ref={button} onClick={() => setOpen(true)}>Ouvrir le dialogue</button>
    <InventoryItemsImportDialog open={open} onClose={() => setOpen(false)} returnFocusRef={button} />
  </>;
}

function setup() {
  const client = new QueryClient();
  const ui = () => <QueryClientProvider client={client}><Harness /></QueryClientProvider>;
  const rendered = render(ui());
  fireEvent.click(screen.getByRole("button", { name: "Ouvrir le dialogue" }));
  return { refresh: () => rendered.rerender(ui()) };
}

function upload(text: string) {
  const file = new File([text], "articles.csv", { type: "text/csv" });
  Object.defineProperty(file, "text", { value: async () => text });
  fireEvent.change(screen.getByLabelText("Fichier du catalogue"), { target: { files: [file] } });
}

describe("import du catalogue", () => {
  beforeEach(() => {
    mocks.tenant = "tenant-a";
    mocks.company = { name: "Société européenne", currency: "EUR" };
    mocks.companyLoading = false;
    mocks.permissions = ["inventory.import", "inventory.manage_catalog"];
    mocks.rpc.mockReset();
    mocks.rpc.mockImplementation(async (_fn, request) => ({
      data: { batch_id: request._data.batch_id, mode: "create", total: request._data.rows.length, valid: request._data.rows.length, errors: [], rows: [] },
      error: null,
    }));
  });

  it("waits for the real currency, requires visible confirmation and focuses the initiating button", async () => {
    mocks.company = null;
    mocks.companyLoading = true;
    const { refresh } = setup();
    upload("Nom;Prix de vente\nPapier;12,50\n");
    await screen.findByText("Chargement de la devise de la société…");
    expect(screen.getByRole("button", { name: "Prévisualiser" })).toBeDisabled();
    expect(mocks.rpc).not.toHaveBeenCalled();

    mocks.company = { name: "Société européenne", currency: "EUR" };
    mocks.companyLoading = false;
    refresh();
    fireEvent.click(await screen.findByLabelText("Utiliser EUR pour les prix de vente sans devise"));
    fireEvent.click(screen.getByRole("button", { name: "Prévisualiser" }));
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledWith("inventory_import", expect.objectContaining({
      _action: "preview", _data: expect.objectContaining({
        expected_tenant_id: "tenant-a", default_sales_currency: "EUR", number_format: "fr",
        rows: [{ name: "Papier", selling_price: "12,50" }],
      }),
    })));
    await screen.findByRole("button", { name: "Appliquer les lots" });
    fireEvent.click(screen.getByRole("button", { name: "Fermer" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Ouvrir le dialogue" })).toHaveFocus());
  });

  it("previews every batch first and retries with the original ID after an uncertain apply", async () => {
    const applies: string[] = [];
    mocks.rpc.mockImplementation(async (_fn, { _action, _data }) => {
      if (_action === "preview") return {
        data: { batch_id: _data.batch_id, total: _data.rows.length, valid: _data.rows.length, errors: [], rows: [] }, error: null,
      };
      applies.push(_data.batch_id);
      if (applies.length === 2) return { data: null, error: { message: "Connexion interrompue" } };
      return { data: { batch_id: _data.batch_id, inserted: applies.length === 1 ? 500 : 1, updated: 0, replayed: applies.length === 3, errors: [] }, error: null };
    });
    setup();
    upload("name\n" + Array.from({ length: 501 }, (_, i) => "Article " + i).join("\n"));
    fireEvent.click(await screen.findByRole("button", { name: "Prévisualiser" }));
    fireEvent.click(await screen.findByRole("button", { name: "Appliquer les lots" }));
    await screen.findByText(/Connexion interrompue/);
    expect(mocks.rpc.mock.calls.map(([, request]) => request._action)).toEqual(["preview", "preview", "apply", "apply"]);
    expect(screen.getByText("500 créations, 0 mises à jour confirmées.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Réessayer l’application" }));
    await screen.findByText("501 créations, 0 mises à jour confirmées.");
    expect(applies[2]).toBe(applies[1]);
  });

  it("shows missing rights without needing Administration access", () => {
    mocks.permissions = ["inventory.move"];
    setup();
    expect(screen.getByText("Les droits d’import et de gestion du catalogue sont requis.")).toBeInTheDocument();
    expect(screen.queryByLabelText("Fichier du catalogue")).not.toBeInTheDocument();
  });
});
