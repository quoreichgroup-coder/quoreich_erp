import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { configure, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import APTransactions from "@/pages/APTransactions";
import SalesTransactions from "@/pages/SalesTransactions";

// Écrans complets : marge pour un poste ou un serveur de CI chargé.
vi.setConfig({ testTimeout: 20_000 });
configure({ asyncUtilTimeout: 10_000 });

// Recherche par texte et non par rôle : sur une page entière, `getByRole` avec un nom recalcule les styles de chaque
// élément (environ 0,7 s par appel sous jsdom), ce qui faisait dépasser le délai du test.
const button = { selector: "button" };

const transport = vi.hoisted(() => ({ api: true, headerOnly: false, post: vi.fn(), put: vi.fn(), rpc: vi.fn() }));
const tenant = "company";
const user = { id: "actor" };
const exactQuantity = "99999999999999.9999";
const exactTotal = "90071992547409.91";
const date = new Date().toISOString().slice(0, 10);
const partner = { id: "partner", name: "Partenaire", currency: "XOF" };
const quote = { id: "quote", quote_number: "QT-1", customer_id: partner.id, customer: partner, status: "draft",
  quote_date: date, valid_until: date, total: 12500000000000 };
const bill = { id: "bill", invoice_number: "AP-1", invoice_date: date, due_date: date, supplier_id: partner.id,
  supplier: partner, status: "draft", approval_status: "draft", amount_paid: 0, created_by: user.id,
  subtotal: Number(exactTotal), total: Number(exactTotal), tax_amount: 0, control_total: Number(exactTotal) };

function quoteLine(withText: boolean) {
  return { id: "quote-line", description: "Article", quantity: Number(exactQuantity),
    ...(withText ? { quantity_text: exactQuantity } : {}), unit_price: 0.125, discount_pct: 0, tax_code_id: null,
    price_amount: "0.125", price_source: "sales_default", price_currency: "XOF", price_unit: "kg", item_id: "article" };
}

function billLines(withText: boolean) {
  if (transport.headerOnly) return [];
  return [
    { id: "bill-line-1", description: "Article", quantity: Number(exactQuantity),
      ...(withText ? { quantity_text: exactQuantity } : {}), unit_price: 0, discount_pct: 0, line_no: 1, tax_code_id: null },
    { id: "bill-line-2", description: "Prix accepté", quantity: 1, unit_price: Number(exactTotal), price_amount: exactTotal,
      discount_pct: 0, line_no: 2, tax_code_id: null },
  ];
}

vi.mock("@/api/client", async (original) => ({ ...await original<typeof import("@/api/client")>(),
  isApiEnabled: () => transport.api, apiPost: transport.post, apiPut: transport.put,
  apiGet: async (url: string) => {
    if (url === "/api/v1/sales/quotations") return [quote];
    if (url === "/api/v1/sales/quotations/quote/lines") return [quoteLine(true)];
    if (url === "/api/v1/ap/invoices") return [{ ...bill, control_total_text: exactTotal, subtotal_text: exactTotal }];
    if (url === "/api/v1/ap/invoices/bill/lines") return billLines(true);
    if (url === "/api/v1/ap/suppliers" || url === "/api/v1/ar/customers") return [partner];
    return [];
  },
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {
  from(table: string) {
    let selector = "";
    const query = {
      select(value: string) { selector = value; return query; },
      eq: () => query, order: () => query, limit: () => query, range: () => query, in: () => query, is: () => query,
      retry: () => query,
      maybeSingle: async () => ({ data: null, error: null }),
      then(resolve: (value: unknown) => void) {
        const exact = selector.includes("quantity_text:quantity::text");
        const values = {
          quotations: [quote], quote_lines: [quoteLine(exact)], customers: [partner], suppliers: [partner],
          ap_invoice_lines: billLines(exact),
          ap_invoices: [{ ...bill,
            ...(selector.includes("control_total_text:control_total::text") ? { control_total_text: exactTotal } : {}),
            ...(selector.includes("subtotal_text:subtotal::text") ? { subtotal_text: exactTotal } : {}),
          }],
        };
        resolve({ data: values[table] ?? [], error: null });
      },
    };
    return query;
  },
  rpc: (name: string, args: unknown) => {
    if (name === "document_item_page") return { abortSignal: async () => ({ data: [], error: null }) };
    return transport.rpc(name, args);
  },
} }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user }), useOptionalAuth: () => ({ user }) }));
vi.mock("@/hooks/use-tenant", () => ({ useTenantId: () => ({ data: tenant }), fetchTenantId: async () => tenant }));
vi.mock("@/hooks/use-tenant-currency", () => ({ useTenantCurrency: () => "XOF", useTenantInfo: () => ({ data: { currency: "XOF" } }) }));
vi.mock("@/hooks/use-my-access", () => ({ useMyAccess: () => ({ data: { permissions: ["ap.invoice", "procurement.requisition", "procurement.order"] } }), moduleCan: () => () => true }));
vi.mock("@/hooks/use-document-analytics", () => ({ useDocumentAnalytics: () => ({}), useLineAnalytics: () => ({}) }));
vi.mock("@/components/AnalyticSelectors", () => ({ AnalyticSelectors: () => null }));
vi.mock("@/components/LineAnalyticsEditor", () => ({ LineAnalyticsEditor: () => null }));
vi.mock("@/components/PageShell", () => ({ PageShell: ({ children }: { children: ReactNode }) => <>{children}</> }));
vi.mock("@/hooks/use-sales-data", async (original) => ({ ...await original<typeof import("@/hooks/use-sales-data")>(),
  useMySalesRoles: () => ({ data: { canCreate: true } }),
}));

function renderPage(page: ReactNode, backend: string, headerOnly = false) {
  transport.api = backend === "Java";
  transport.headerOnly = headerOnly;
  transport.post.mockReset().mockResolvedValue({});
  transport.put.mockReset().mockResolvedValue({ id: bill.id });
  transport.rpc.mockReset().mockResolvedValue({ data: { id: bill.id }, error: null });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<MemoryRouter><QueryClientProvider client={client}>{page}</QueryClientProvider></MemoryRouter>);
}

it.each(["Java", "Supabase"])("keeps the historical Sales quantity and accepted price when editing a quote through %s", async (backend) => {
  renderPage(<SalesTransactions />, backend);
  fireEvent.click(await screen.findByText("Modifier", button));
  expect(await screen.findByLabelText("Quantité ligne 1")).toHaveValue(exactQuantity);
  fireEvent.change(screen.getByLabelText("Libellé ligne 1"), { target: { value: "Libellé modifié" } });
  fireEvent.click(screen.getByText("Enregistrer", button));
  const line = expect.objectContaining({ description: "Libellé modifié", quantity: exactQuantity,
    unit_price: "0.125", item_id: "article", price_source: "sales_default", price_currency: "XOF" });
  await waitFor(() => expect(transport.api ? transport.post : transport.rpc).toHaveBeenCalledWith(
    transport.api ? "/api/v1/sales/actions/update_sales_quotation" : "update_sales_quotation",
    expect.objectContaining({ _quote_id: "quote", _lines: [line] }),
  ));
});

it.each(["Java", "Supabase"])("retains AP quantity and detects a one-centime control difference through %s", async (backend) => {
  renderPage(<APTransactions />, backend);
  fireEvent.click(await screen.findByText("Modifier", button));
  await waitFor(() => expect(screen.getByLabelText("Quantité ligne 1")).toHaveValue(exactQuantity));
  const control = screen.getByLabelText("Montant TTC de la facture");
  expect(control).toHaveValue(exactTotal);
  expect(screen.queryByText(/diffère du montant TTC/)).toBeNull();
  fireEvent.change(control, { target: { value: "90071992547409.90" } });
  expect(screen.getByText(/diffère du montant TTC/)).toBeInTheDocument();
  fireEvent.change(control, { target: { value: exactTotal } });
  fireEvent.click(screen.getByText("Enregistrer", button));
  const header = expect.objectContaining({ control_total: exactTotal });
  const lines = [expect.objectContaining({ quantity: exactQuantity, unit_price: "0" }),
    expect.objectContaining({ quantity: 1, unit_price: exactTotal })];
  if (transport.api) {
    await waitFor(() => expect(transport.put).toHaveBeenCalledWith("/api/v1/ap/invoices/bill/with-lines",
      expect.objectContaining({ header, lines })));
  } else {
    await waitFor(() => expect(transport.rpc).toHaveBeenCalledWith("save_document_draft",
      expect.objectContaining({ _kind: "AP", _id: "bill", _header: header, _lines: lines })));
  }
});

it.each(["Java", "Supabase"])("preserves the exact historical AP subtotal when saving a header edit through %s", async (backend) => {
  renderPage(<APTransactions />, backend, true);
  fireEvent.click(await screen.findByText("Modifier", button));
  await waitFor(() => expect(screen.getByLabelText("Libellé ligne 1")).toHaveValue("Montant facturé"));
  expect(screen.getByLabelText("Prix unitaire ligne 1")).toHaveValue(exactTotal);
  expect(screen.queryByText(/diffère du montant TTC/)).toBeNull();
  fireEvent.change(screen.getByLabelText("Échéance"), { target: { value: "2027-01-02" } });
  fireEvent.click(screen.getByText("Enregistrer", button));

  const header = expect.objectContaining({ due_date: "2027-01-02" });
  const lines = [expect.objectContaining({ description: "Montant facturé", quantity: 1, unit_price: exactTotal })];
  if (transport.api) {
    await waitFor(() => expect(transport.put).toHaveBeenCalledWith("/api/v1/ap/invoices/bill/with-lines",
      expect.objectContaining({ header, lines })));
  } else {
    await waitFor(() => expect(transport.rpc).toHaveBeenCalledWith("save_document_draft",
      expect.objectContaining({ _kind: "AP", _id: "bill", _header: header, _lines: lines })));
  }
});
