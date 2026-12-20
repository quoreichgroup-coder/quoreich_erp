import { useRef, useState } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { ProductionBomReview } from "../ProductionBomReview";
import { bom, context } from "./fixtures";

it("returns focus to the initiating review button when the controlled dialog closes", async () => {
  function Harness() {
    const [open, setOpen] = useState(false);
    const origin = useRef<HTMLButtonElement | null>(null);
    return <><button ref={origin} onClick={() => setOpen(true)}>Valider BOM</button>
      {open && <ProductionBomReview bom={bom()} context={context()} pending={false} error="" returnFocusRef={origin}
        onClose={() => setOpen(false)} onRefresh={vi.fn()} onAction={vi.fn()} />}</>;
  }
  render(<Harness />);
  const trigger = screen.getByRole("button", { name: "Valider BOM" });
  fireEvent.click(trigger);
  expect(screen.getByRole("dialog")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Fermer" }));
  await waitFor(() => expect(trigger).toHaveFocus());
});

it("prevents a contributor from approving even when they also hold the approval permission", () => {
  const action = vi.fn();
  render(<ProductionBomReview bom={bom({ state: "submitted" })} context={context()} userId="author" pending={false} error=""
    returnFocusRef={{ current: null }} onClose={vi.fn()} onRefresh={vi.fn()} onAction={action} />);
  expect(screen.getByRole("button", { name: "Approuver" })).toBeDisabled();
  expect(screen.getByText(/Vous avez contribué/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Approuver" }));
  expect(action).not.toHaveBeenCalled();
});

it("rejects a zero-length validity interval before submission", () => {
  const action = vi.fn();
  render(<ProductionBomReview bom={bom()} context={context()} userId="author" pending={false} error=""
    returnFocusRef={{ current: null }} onClose={vi.fn()} onRefresh={vi.fn()} onAction={action} />);
  fireEvent.change(screen.getByLabelText(/Valide jusqu/), { target: { value: "2027-01-01" } });
  expect(screen.getByRole("button", { name: "Soumettre" })).toBeDisabled();
  expect(screen.getByRole("alert")).toHaveTextContent(/date de fin/);
});

it("explains controlled replacement while sending only the versioned approval command", () => {
  const action = vi.fn();
  render(<ProductionBomReview bom={bom({ state: "submitted", valid_from: "2027-06-01",
    source: { id: "source", code: "BOM-000001", revision: 1, valid_from: "2027-01-01", valid_until: null } })}
    context={context()} userId="reviewer" pending={false} error="" returnFocusRef={{ current: null }} onClose={vi.fn()} onRefresh={vi.fn()} onAction={action} />);
  expect(screen.getByText(/L’approbation clôturera la révision 1/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Approuver" }));
  expect(action).toHaveBeenCalledWith("approve", { id: "bom", row_version: 3 });
});

it("proposes child-inherited dates and refuses to submit outside their shared period", () => {
  const action = vi.fn();
  render(<ProductionBomReview bom={bom({ valid_from: null, valid_until: null,
    review_constraints: { valid_from: "2030-01-01", valid_until: "2031-01-01", has_common_period: true,
      children: [{ id: "child", code: "BOM-CHILD", revision: 2, row_version: 4, state: "approved", valid_from: "2030-01-01", valid_until: "2031-01-01" }] } })}
    context={context()} pending={false} error="" returnFocusRef={{ current: null }} onClose={vi.fn()} onRefresh={vi.fn()} onAction={action} />);
  expect(screen.getByLabelText("Valide à partir du")).toHaveValue("2030-01-01");
  expect(screen.getByLabelText(/Valide jusqu/)).toHaveValue("2031-01-01");
  expect(screen.getByRole("region", { name: "Validité des versions enfants" })).toHaveTextContent("BOM-CHILD");
  fireEvent.change(screen.getByLabelText(/Valide jusqu/), { target: { value: "2032-01-01" } });
  expect(screen.getByRole("button", { name: "Soumettre" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Soumettre" }));
  expect(action).not.toHaveBeenCalled();
});
