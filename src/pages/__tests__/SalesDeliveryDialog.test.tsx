import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SalesDeliveryDialog as DeliverDialog } from "@/components/SalesDeliveryDialog";
vi.mock("@/hooks/use-tenant", () => ({ useTenantId: () => ({ data: "tenant" }) }));

const mutation = vi.hoisted(() => ({ mutateAsync: vi.fn().mockResolvedValue("delivery"), isPending: false }));
vi.mock("@/hooks/use-sales-data", async (original) => ({ ...await original<typeof import("@/hooks/use-sales-data")>(),
  useSoLines: () => ({ data: [{ id: "line", description: "Farine", quantity: 5, quantity_delivered: 2 }] }),
  usePostDelivery: () => mutation,
  useSalesDeliveryWarehouses: () => ({ data: [{ id: "wh", code: "A", name: "Dépôt A" }], isSuccess: true }),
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
});
