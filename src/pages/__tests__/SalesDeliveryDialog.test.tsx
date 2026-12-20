import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SalesDeliveryDialog as DeliverDialog } from "@/components/SalesDeliveryDialog";
vi.mock("@/hooks/use-tenant", () => ({ useTenantId: () => ({ data: "tenant" }) }));

const mutation = vi.hoisted(() => ({ mutateAsync: vi.fn().mockResolvedValue("delivery"), isPending: false }));
vi.mock("@/hooks/use-sales-data", async (original) => ({ ...await original<typeof import("@/hooks/use-sales-data")>(),
  useSoLines: () => ({ data: [{ id: "line", item_id: "item", description: "Farine", quantity: 5, quantity_delivered: 2 }] }),
  usePostDelivery: () => mutation,
  useSalesDeliveryWarehouses: () => ({ data: [{ id: "wh", code: "A", name: "Dépôt A" }, { id: "whb", code: "B", name: "Dépôt B" }], isSuccess: true }),
}));
// ST-26 (V371) : le dépôt B est géré par emplacement ; A02 contient l'article, A03 contient un autre article.
vi.mock("@/hooks/use-inventory-data", () => ({
  useWarehouses: () => ({ data: [{ id: "wh", bin_managed: false }, { id: "whb", bin_managed: true }] }),
}));
vi.mock("@/hooks/use-warehouse-bins", () => ({
  useBinStock: () => ({ data: [
    { item_id: "item", warehouse_id: "whb", bin_id: "a02", quantity: "6", bin: { code: "A02" } },
    { item_id: "autre", warehouse_id: "whb", bin_id: "a03", quantity: "9", bin: { code: "A03" } },
  ] }),
}));

describe("Dépôt de livraison", () => {
  it("transmet le dépôt choisi avec la quantité restante", async () => {
    const close = vi.fn();
    render(<DeliverDialog soId="order" onClose={close} />);
    fireEvent.change(screen.getByLabelText(/Dépôt de sortie/), { target: { value: "wh" } });
    fireEvent.click(screen.getByRole("button", { name: "Livrer" }));
    await waitFor(() => expect(mutation.mutateAsync).toHaveBeenCalledWith({ so_id: "order", lines: [{ so_line_id: "line", quantity: 3, warehouse_id: "wh" }] }));
    expect(close).toHaveBeenCalled();
  });

  it("dans un dépôt géré par emplacement, propose les emplacements qui contiennent l'article et transmet le choix", async () => {
    mutation.mutateAsync.mockClear();
    render(<DeliverDialog soId="order" onClose={vi.fn()} />);
    expect(screen.queryByLabelText(/Emplacement de prélèvement/)).toBeNull();
    fireEvent.change(screen.getByLabelText(/Dépôt de sortie/), { target: { value: "whb" } });
    const bin = screen.getByLabelText(/Emplacement de prélèvement/);
    expect([...bin.querySelectorAll("option")].map((o) => o.textContent)).toEqual(["Automatique (emplacement fixe, puis premier entré)", "A02 — 6"]);
    fireEvent.change(bin, { target: { value: "a02" } });
    fireEvent.click(screen.getByRole("button", { name: "Livrer" }));
    await waitFor(() => expect(mutation.mutateAsync).toHaveBeenCalledWith({ so_id: "order",
      lines: [{ so_line_id: "line", quantity: 3, warehouse_id: "whb", bin_id: "a02" }] }));
  });
});
