import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import ProcurementTransactions from "@/pages/ProcurementTransactions";

const backend = vi.hoisted(() => ({ api: true, put: vi.fn(), rpc: vi.fn(), select: vi.fn() }));
const decimal = "1.234567890123456789";
const tenant = "company";
const user = { id: "buyer" };

function requisition(withQuantityText: boolean) {
  return {
    id: "request", pr_number: "DA-EXACT", status: "draft", description: "Avant", estimated_total: 2.47,
    request_date: "2026-12-02", requested_by: user.id,
    lines: [{ id: "source-line", item_id: "item", description: "Article", quantity: Number(decimal),
      ...(withQuantityText ? { quantity_text: decimal } : {}), estimated_unit_cost: 2 }],
  };
}

function purchaseOrder(withQuantityText: boolean) {
  return {
    id: "order", po_number: "BC-EXACT", status: "draft", supplier_id: "supplier",
    supplier: { name: "Fournisseur" }, order_date: "2026-12-02", total: 2.47,
    lines: [{ id: "po-line", item_id: "item", description: "Article", quantity: Number(decimal),
      ...(withQuantityText ? { quantity_text: decimal } : {}), unit_cost: 2, requisition_line_id: "source-line" }],
  };
}

vi.mock("@/api/client", async (original) => ({ ...await original<typeof import("@/api/client")>(),
  isApiEnabled: () => backend.api,
  apiGet: async (url: string) => url.endsWith("/requisitions") ? [requisition(true)]
    : url.endsWith("/purchase-orders") ? [purchaseOrder(true)] : url === "/api/v1/me" ? { tenant_id: tenant } : [],
  apiPut: backend.put,
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {
  from(table: string) {
    let selector = "";
    const query = {
      select(value: string) { selector = value; backend.select(table, value); return query; },
      eq: () => query, order: () => query, limit: () => query, range: () => query, in: () => query,
      single: async () => ({ data: table === "profiles" ? { tenant_id: tenant } : null }),
      then(resolve: (value: unknown) => void) {
        const withQuantityText = selector.includes("quantity_text:quantity::text");
        const data = table === "purchase_requisitions" ? [requisition(withQuantityText)]
          : table === "purchase_orders" ? [purchaseOrder(withQuantityText)] : [];
        resolve({ data, error: null });
      },
    };
    return query;
  },
  rpc: backend.rpc,
} }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user }), useOptionalAuth: () => ({ user }) }));
vi.mock("@/hooks/use-tenant", () => ({ useTenantId: () => ({ data: tenant }) }));
vi.mock("@/hooks/use-tenant-currency", () => ({ useTenantInfo: () => ({ data: { currency: "XOF" } }) }));
vi.mock("@/hooks/use-my-access", () => ({ useMyAccess: () => ({ data: { permissions: ["procurement.requisition", "procurement.order"] } }), moduleCan: () => () => true }));
vi.mock("@/hooks/use-inventory-read", () => ({ useInventoryRows: () => ({ data: [] }) }));
vi.mock("@/hooks/use-supplier-returns", () => ({ useSupplierReturns: () => ({ data: [] }) }));
vi.mock("@/hooks/use-document-analytics", () => ({ useDocumentAnalytics: () => ({}), useLineAnalytics: () => ({}) }));
vi.mock("@/components/AnalyticSelectors", () => ({ AnalyticSelectors: () => null }));
vi.mock("@/components/LineAnalyticsEditor", () => ({ LineAnalyticsEditor: () => null }));
vi.mock("@/components/PageShell", () => ({ PageShell: ({ children }: { children: ReactNode }) => <>{children}</> }));

it.each(["Java", "Supabase"])("keeps the exact linked PR quantity when editing only the header through %s", async (transport) => {
  backend.api = transport === "Java";
  backend.put.mockReset().mockResolvedValue({});
  backend.rpc.mockReset().mockResolvedValue({ data: [], error: null });
  backend.select.mockClear();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<MemoryRouter><QueryClientProvider client={client}><ProcurementTransactions /></QueryClientProvider></MemoryRouter>);

  fireEvent.click(await screen.findByRole("button", { name: "Modifier" }));
  const quantity = (screen.getByLabelText("Quantité ligne 1") as HTMLInputElement).value;
  fireEvent.change(screen.getByLabelText("Objet de la demande"), { target: { value: "Après" } });
  fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));

  const line = { id: "source-line", quantity: decimal };
  if (backend.api) {
    await waitFor(() => expect(backend.put).toHaveBeenCalledWith("/api/v1/procurement/documents/PR/request",
      expect.objectContaining({ description: "Après", lines: [expect.objectContaining(line)] })));
  } else {
    await waitFor(() => expect(backend.rpc).toHaveBeenCalledWith("save_document_draft", expect.objectContaining({
      _kind: "PR", _id: "request", _header: expect.objectContaining({ description: "Après" }),
      _lines: [expect.objectContaining(line)],
    })));
    expect(backend.select).toHaveBeenCalledWith("purchase_requisitions", expect.stringContaining("quantity_text:quantity::text"));
  }
  expect(quantity).toEqual(decimal);
});

it.each(["Java", "Supabase"])("keeps the source and exact PO quantity when editing only the header through %s", async (transport) => {
  backend.api = transport === "Java";
  backend.put.mockReset().mockResolvedValue({});
  backend.rpc.mockReset().mockResolvedValue({ data: [], error: null });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<MemoryRouter><QueryClientProvider client={client}><ProcurementTransactions /></QueryClientProvider></MemoryRouter>);
  fireEvent.mouseDown(screen.getByRole("tab", { name: /Commandes fournisseurs/ }), { button: 0, ctrlKey: false });
  fireEvent.click(await screen.findByRole("button", { name: "Modifier" }));
  expect(screen.getByLabelText("Quantité ligne 1")).toHaveValue(decimal);
  fireEvent.change(screen.getByLabelText("Livraison prévue"), { target: { value: "2026-12-05" } });
  fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));

  const line = expect.objectContaining({ item_id: "item", quantity: decimal, requisition_line_id: "source-line" });
  if (backend.api) {
    await waitFor(() => expect(backend.put).toHaveBeenCalledWith("/api/v1/procurement/documents/PO/order",
      expect.objectContaining({ expected_date: "2026-12-05", lines: [line] })));
  } else {
    await waitFor(() => expect(backend.rpc).toHaveBeenCalledWith("save_document_draft", expect.objectContaining({
      _kind: "PO", _id: "order", _header: expect.objectContaining({ expected_date: "2026-12-05" }), _lines: [line],
    })));
  }
});
