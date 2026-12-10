import { useState } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, expect, it, vi } from "vitest";
import { CommercialLinesEditor, toSalesLines } from "@/components/CommercialLinesEditor";
import { DocumentLinesEditor } from "@/components/DocumentLinesEditor";
import { CreateQuotationDialog } from "@/pages/SalesTransactions";
import { restorePriceSnapshot, documentPricesReady, type PriceContext } from "@/lib/document-item-price";
import { emptyLine, type DraftLine } from "@/lib/invoice-lines";
import { i18n } from "@/i18n";

const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock("@/hooks/use-tenant", () => ({ useTenantId: () => ({ data: "tenant" }) }));
vi.mock("@/api/client", async (original) => ({ ...await original<typeof import("@/api/client")>(), isApiEnabled: () => true, apiGet: http.get, apiPost: http.post }));
vi.mock("@/hooks/use-ar-data", () => ({ useCustomers: () => ({ data: [{id:"customer", name:"Client test"}] }) }));
vi.mock("@/hooks/use-tax-codes", () => ({ useTaxCodes: () => ({ data: [] }) }));
const item = (id: string) => ({ id, code: id, name: "Article " + id, unit: "kg", item_type: "stock" });
const offer = (amount: string) => ({ matched: true, amount, currency: "EUR", unit: "kg", source: "sales_default", supplier_item_id: null, reason: null });

function Form() {
  const [lines,setLines] = useState([emptyLine()]);
  const [date,setDate] = useState("2026-01-10");
  return <><CommercialLinesEditor priceContext={{ module: "sales", date, currency: "EUR" }} lines={lines} onChange={setLines} taxCodes={[]} />
    <input aria-label="Date" value={date} onChange={e => setDate(e.target.value)} />
    <output>{JSON.stringify(toSalesLines(lines))}</output></>;
}
async function mount() {
  const view=render(<QueryClientProvider client={new QueryClient()}><Form /></QueryClientProvider>);
  await screen.findByRole("option", { name: /Article B/ });
  return { saved: () => JSON.parse(view.container.querySelector("output")!.textContent!)[0],
    choose: (id: string) => fireEvent.change(screen.getByLabelText("Article ligne 1"), { target: { value: id } }),
    price: () => screen.getByLabelText("Prix unitaire ligne 1") };
}
beforeEach(async () => {
  await i18n.changeLanguage("fr");
  http.get.mockReset().mockImplementation(async (path: string) => path.includes("after=B") ? [] : path.includes("after=A") ? [item("B")] : [item("A")]);
  http.post.mockReset();
});

it("reads every catalogue page and sends the exact accepted price and unit from the sales form", async () => {
  http.post.mockResolvedValue(offer("90071992547409.91"));
  const form=await mount();
  form.choose("B");
  await waitFor(() => expect(form.saved()).toMatchObject({ item_id: "B", unit_price: "90071992547409.91", price_unit: "kg", price_currency: "EUR", price_source: "sales_default" }));
  expect(http.post).toHaveBeenCalledWith("/api/v1/sales/document-items/resolve-price", { itemId: "B", supplierId: null, date: "2026-01-10", currency: "EUR", quantity: "1" });
  fireEvent.change(screen.getByLabelText("Libellé ligne 1"), { target: { value: "Autre description" } });
  expect(form.saved().item_id).toBe("B");
});

it("keeps a manual correction while a price lookup is pending and requires an explicit replacement", async () => {
  let resolve!: (value: ReturnType<typeof offer>) => void;
  http.post.mockImplementation(() => new Promise(done => { resolve = done; }));
  const form=await mount();
  form.choose("A");
  await waitFor(() => expect(http.post).toHaveBeenCalledTimes(1));
  fireEvent.change(form.price(), { target: { value: "123,45" } });
  await act(async () => resolve(offer("99")));
  expect(form.saved()).toMatchObject({ unit_price:"123.45", price_source:"manual" });
  fireEvent.click(await screen.findByRole("button",{name:/Appliquer 99/}));
  expect(form.saved()).toMatchObject({ unit_price:"99", price_source:"sales_default" });
});

it("ignores a late response after the date or article changes and explains an incompatible price", async () => {
  let stale!: (value: ReturnType<typeof offer>) => void;
  http.post.mockImplementationOnce(() => new Promise(done => { stale = done; }))
    .mockResolvedValue({ matched:false,amount:null,reason:"date_mismatch" });
  const form=await mount();
  form.choose("A");
  await waitFor(() => expect(http.post).toHaveBeenCalledTimes(1));
  fireEvent.change(screen.getByLabelText("Date"),{ target:{ value:"2026-12-01" } });
  form.choose("B");
  expect(await screen.findByText("Tarif hors période")).toBeInTheDocument();
  await act(async () => stale(offer("1000")));
  expect(form.saved()).toMatchObject({item_id:"B",unit_price:""});
});

it("submits the selected item from the quote dialog after the real company currency arrives", async () => {
  let setCompany!: (company: { currency: string }) => void;
  http.get.mockImplementation(async (path: string) => {
    if (path === "/api/v1/tenant") return new Promise(resolve => { setCompany = resolve; });
    if (path.includes("/exposure")) return [];
    return path.includes("after=A") ? [] : [item("A")];
  });
  http.post.mockImplementation(async (path: string) => path.endsWith("resolve-price") ? offer("97.63") : "quote");
  const close=vi.fn();
  render(<QueryClientProvider client={new QueryClient()}><CreateQuotationDialog open onClose={close} /></QueryClientProvider>);
  fireEvent.change(screen.getByLabelText("Client *"),{target:{value:"customer"}});
  const select=await screen.findByLabelText("Article ligne 1");
  expect(select).toBeDisabled();
  await act(async () => setCompany({ currency:"EUR" }));
  await waitFor(() => expect(select).toBeEnabled());
  fireEvent.change(select,{target:{value:"A"}});
  await waitFor(() => expect(screen.getByLabelText("Prix unitaire ligne 1")).toHaveValue("97.63"));
  fireEvent.click(screen.getByRole("button",{name:"Créer"}));
  await waitFor(() => expect(close).toHaveBeenCalled());
  expect(http.post).toHaveBeenCalledWith("/api/v1/sales/actions/create_sales_quotation",expect.objectContaining({
    _customer_id:"customer", _lines:[expect.objectContaining({ item_id:"A", unit_price:"97.63", price_source:"sales_default", price_unit:"kg", price_currency:"EUR" })],
  }));
});

it("keeps a reopened PO-sourced invoice line identity read-only while allowing its description and price", async () => {
  const initial = { ...emptyLine(), item_id: "A", poLineId: "po-line", description: "Article A", unitPrice: "12" };
  function Reopened() {
    const [lines,setLines] = useState<DraftLine[]>([initial]);
    return <CommercialLinesEditor lines={lines} onChange={setLines} taxCodes={[]}
      priceContext={{ module: "ap", supplierId: "vendor", date: "2026-08-01", currency: "EUR" }} />;
  }
  render(<QueryClientProvider client={new QueryClient()}><Reopened /></QueryClientProvider>);
  await screen.findByRole("option",{name:/Article B/});
  expect(screen.getByLabelText("Article ligne 1")).toBeDisabled();
  expect(screen.getByLabelText("Libellé ligne 1")).toBeEnabled();
  expect(screen.getByLabelText("Prix unitaire ligne 1")).toBeEnabled();
  fireEvent.click(screen.getByTestId("btn-add-line"));
  expect(screen.getByLabelText("Article ligne 2")).toBeEnabled();
});

it.each(["procurement", "ap"] as const)("reopens %s with its accepted supplier context and requires a decision after changing it", async (module) => {
  const original: PriceContext = { module, date: "2026-08-01", currency: "EUR", supplierId: "A" };
  const saved = { item_id: "B", price_currency: "EUR", price_amount: "12.3456", price_unit: "kg", price_source: "supplier_item", supplier_item_id: "tarif-A" };
  function Editor({ ctx }: { ctx: PriceContext }) {
    const [lines,setLines] = useState<DraftLine[]>(() => [{ ...emptyLine(), ...restorePriceSnapshot(saved, original, "2"),
      quantity: "2", unitPrice: saved.price_amount, description: "Ancien prix" }]);
    return <>{module === "ap"
      ? <CommercialLinesEditor lines={lines} onChange={setLines} taxCodes={[]} priceContext={ctx} />
      : <DocumentLinesEditor lines={lines} onChange={next => setLines(next.map(l => ({ ...emptyLine(), ...l })))} priceContext={ctx} />}
      <output>{JSON.stringify({ ready: documentPricesReady(lines,ctx), ...toSalesLines(lines)[0] })}</output></>;
  }
  const client = new QueryClient();
  const form = (ctx: PriceContext) => <QueryClientProvider client={client}><Editor ctx={ctx} /></QueryClientProvider>;
  const view = render(form(original));
  await screen.findByRole("option",{name:/Article B/});
  const state = () => JSON.parse(view.container.querySelector("output")!.textContent!);
  expect(state()).toMatchObject({ ready:true, unit_price:"12.3456", price_source:"supplier_item", supplier_item_id:"tarif-A" });
  view.unmount();
  const reopened = render(form(original));
  const current = () => JSON.parse(reopened.container.querySelector("output")!.textContent!);
  reopened.rerender(form({ ...original, date:"2026-09-01" }));
  expect(current().ready).toBe(false);
  reopened.rerender(form(original));
  fireEvent.change(screen.getByLabelText("Quantité ligne 1"),{target:{value:"3"}});
  expect(current().ready).toBe(false);
  fireEvent.change(screen.getByLabelText("Quantité ligne 1"),{target:{value:"2"}});
  expect(current().ready).toBe(true);
  reopened.rerender(form({ ...original, supplierId:"B" }));
  expect(current().ready).toBe(false);
  expect(http.post).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button",{name:"Conserver le montant en EUR"}));
  expect(current()).toMatchObject({ ready:true, unit_price:"12.3456", price_source:"manual", supplier_item_id:null });
});

it("waits for the new selection's own price when the same article was already priced", async () => {
  let finish!: (value: ReturnType<typeof offer>) => void;
  http.post.mockResolvedValueOnce(offer("11")).mockResolvedValueOnce(offer("22"))
    .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const form = await mount();
  form.choose("A");
  await waitFor(() => expect(form.price()).toHaveValue("11"));
  form.choose("B");
  await waitFor(() => expect(form.price()).toHaveValue("22"));
  form.choose("A");
  await waitFor(() => expect(http.post).toHaveBeenCalledTimes(3));
  expect(form.price()).toHaveValue("");
  await act(async () => finish(offer("33")));
  await waitFor(() => expect(form.price()).toHaveValue("33"));
});
