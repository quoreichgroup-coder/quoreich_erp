import { useState } from "react";
import { expect, it } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { DocumentLinesEditor } from "@/components/DocumentLinesEditor";
import { toLines } from "@/lib/document-lines";

it("links a service to a purchase line and preserves its reference during edits", () => {
  function Editor() {
    const [lines, setLines] = useState([{ description: "", quantity: "1", unitPrice: "1200000" }]);
    return <><DocumentLinesEditor lines={lines} onChange={setLines}
      items={[{ id: "svc", code: "MAINT", name: "Maintenance", item_type: "service" }]} />
      <output data-testid="saved-lines">{JSON.stringify(toLines(lines))}</output></>;
  }
  render(<Editor />);
  fireEvent.change(screen.getByLabelText("Article ligne 1"), { target: { value: "svc" } });
  expect(screen.getByLabelText("Libellé ligne 1")).toHaveValue("Maintenance");
  fireEvent.change(screen.getByLabelText("Libellé ligne 1"), { target: { value: "Maintenance annuelle" } });
  expect(JSON.parse(screen.getByTestId("saved-lines").textContent!)).toEqual([
    { item_id: "svc", description: "Maintenance annuelle", quantity: 1, unitPrice: "1200000" },
  ]);
});

it("shows the exact line total and rounded header sum", () => {
  const lines = [{ description: "Grand prix", quantity: "1", unitPrice: "90071992547409.91" },
    { description: "Petits prix", quantity: "8", unitPrice: "0.125" }];
  render(<DocumentLinesEditor lines={lines} onChange={() => {}} />);
  expect(within(screen.getAllByRole("row")[1]).getAllByRole("cell")[3].textContent?.replace(/\s/g, "")).toBe("90071992547409,91");
  expect(screen.getByTestId("doc-footer-total").textContent?.replace(/\s/g, "")).toBe("90071992547410,91");
});

it("distinguishes an unpriced purchase line from an explicitly free line", () => {
  const lines = [{ description: "Sans prix", quantity: "1", unitPrice: "" },
    { description: "Gratuit", quantity: "1", unitPrice: "0" }];
  render(<DocumentLinesEditor lines={lines} onChange={() => {}} />);
  const [, unpriced, free] = screen.getAllByRole("row");
  expect(within(unpriced).getAllByRole("cell")[3]).toHaveTextContent(/^—$/);
  expect(within(free).getAllByRole("cell")[3]).toHaveTextContent(/^0$/);
});

it.each([[false, "0,01"], [true, "0,02"]])("uses the stored PO total policy for foreign=%s", (foreign, total) => {
  const lines = [1, 2].map((id) => ({ description: `Ligne ${id}`, quantity: "1", unitPrice: "0.005" }));
  render(<DocumentLinesEditor lines={lines} onChange={() => {}} foreign={foreign} />);
  expect(screen.getByTestId("doc-footer-total")).toHaveTextContent(total);
});
