import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { ProductionBomEditor } from "../ProductionBomEditor";
import { bom, context } from "./fixtures";

it("saves an exact header quantity while keeping linked components protected", () => {
  const save = vi.fn();
  const document = bom({ lines: [{ id: "line", item_id: "part", quantity: "2", child_bom_id: "child" }] });
  render(<ProductionBomEditor bom={document} context={context()} pending={false} onSave={save} onClose={vi.fn()} />);
  expect(screen.getByRole("combobox", { name: "Composant 1" })).toBeDisabled();
  const base = screen.getByRole("textbox", { name: /Quantité de base/ });
  expect(base).not.toBeDisabled();
  fireEvent.change(base, { target: { value: "9007199254740993,123456789" } });
  fireEvent.click(screen.getByRole("button", { name: "Enregistrer le brouillon" }));
  expect(save).toHaveBeenCalledWith({ id: "bom", row_version: 3, base_quantity: "9007199254740993.123456789",
    lines: [{ item_id: "part", quantity: "2" }] });
});

it("does not submit an invalid quantity through an Enter/form event", () => {
  const save = vi.fn();
  render(<ProductionBomEditor bom={bom()} context={context()} pending={false} onSave={save} onClose={vi.fn()} />);
  fireEvent.change(screen.getByRole("textbox", { name: /Quantité de base/ }), { target: { value: "0" } });
  const button = screen.getByRole("button", { name: "Enregistrer le brouillon" });
  expect(button).toBeDisabled();
  fireEvent.submit(button.closest("form")!);
  expect(save).not.toHaveBeenCalled();
});

it("retains the historical name of an archived component on approved content", () => {
  const masterData = context();
  masterData.items[1].status = "archived"; masterData.items[1].unit_active = false;
  render(<ProductionBomEditor bom={bom({ state: "approved" })} context={masterData} pending={false} onSave={vi.fn()} onClose={vi.fn()} />);
  const component = screen.getByRole("combobox", { name: "Composant 1" });
  expect(component).toHaveValue("part");
  expect(within(component).getByRole("option", { name: /A · Sous-ensemble A · Indisponible/ })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Enregistrer le brouillon" })).not.toBeInTheDocument();
});

it("announces unsaved changes and clears the guard when the original quantity is restored", () => {
  const changed = vi.fn();
  render(<ProductionBomEditor bom={bom()} context={context()} pending={false} onSave={vi.fn()} onClose={vi.fn()} onDirtyChange={changed} />);
  const input = screen.getByRole("textbox", { name: /Quantité de base/ });
  fireEvent.change(input, { target: { value: "2" } });
  expect(changed).toHaveBeenLastCalledWith(true);
  expect(screen.getByRole("status")).toHaveTextContent("Modifications non enregistrées");
  fireEvent.change(input, { target: { value: "1" } });
  expect(changed).toHaveBeenLastCalledWith(false);
});
