import { useRef, useState } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { ProductionRoutingReview } from "../ProductionRoutingReview";
import type { ProductionRouting, ProductionRoutingContext } from "@/lib/production";

const source = { id: "wc", code: "WC", name: "Assembly", version: 1, active: true, hours_per_day: "8", headcount: 1,
  calendar_id: null, calendar_version: null, calendar_name: null, calendar_active: null };
const binding = { id: "binding", tenant_id: "tenant", site_id: "site", site_code: "S1", site_name: "Site", work_center_id: "wc", active: true,
  row_version: 1, source_snapshot: source, current_source: source, source_changed: false, usable: true, availability: "UNKNOWN" as const };
function routing(patch: Partial<ProductionRouting> = {}): ProductionRouting {
  return { id: "routing", code: "RTG-000001", name: "Routing", revision: 1, row_version: 3, tenant_id: "tenant", site_id: "site", item_id: "item",
    item_name: "Product", item_code: "P", site_name: "Site", unit_name: "Unit", base_quantity: "1", state: "submitted", is_latest: true,
    source_bom_id: "bom", source_bom_snapshot: { id: "bom", code: "BOM", revision: 1, row_version: 3, item_id: "item", site_id: "site", unit_id: "unit",
      base_quantity: "1", valid_from: "2027-01-01", valid_until: "2030-01-01" }, valid_from: "2027-01-01", valid_until: "2028-01-01", site_timezone: "UTC",
    created_by: "author", updated_by: "author", submitted_by: "author", operations: [{ position: 10, name: "Assemble", binding_id: "binding", binding_version: 1,
      setup_minutes: "0", run_minutes: "1", resource_snapshot: source, resource_current: binding, resource_valid: true }], ...patch };
}
const context: ProductionRoutingContext = { tenant_id: "tenant", can_manage: true, can_approve: true, sources: [], bindings: [binding] };
function show(doc = routing(), actor = "reviewer", error = "") {
  const action = vi.fn(), refresh = vi.fn();
  render(<ProductionRoutingReview routing={doc} context={context} userId={actor} pending={false} error={error} returnFocusRef={{ current: null }}
    onClose={vi.fn()} onRefresh={refresh} onAction={action} />);
  return { action, refresh };
}
it("requires an independent reviewer and sends only the versioned approval command", () => {
  const { action } = show();
  fireEvent.click(screen.getByRole("button", { name: "Approuver" }));
  expect(action).toHaveBeenCalledWith("approve", { id: "routing", row_version: 3 });
});
it("refuses a contributor even if they were replaced as the final editor", () => {
  show(routing({ events: [{ id: "event", action: "save", actor_id: "old-editor", actor_name: "Old editor", created_at: "2026-12-14T00:00:00Z" }] }), "old-editor");
  expect(screen.getByRole("button", { name: "Approuver" })).toBeDisabled();
  expect(screen.getByRole("note")).toHaveTextContent(/Vous avez contribué/);
});
it("inherits the source routing end date for an adjacent revision period", () => {
  const { action } = show(routing({ state: "draft", revision: 2, valid_from: null, valid_until: null,
    source: { id: "source", code: "RTG-000001", revision: 1, valid_from: "2027-01-01", valid_until: "2028-01-01" } }));
  expect(screen.getByLabelText("Valide à partir du")).toHaveValue("2028-01-01");
  expect(screen.getByLabelText(/Valide jusqu/)).toHaveValue("2030-01-01");
  fireEvent.click(screen.getByRole("button", { name: "Soumettre" }));
  expect(action).toHaveBeenCalledWith("submit", { id: "routing", row_version: 3, valid_from: "2028-01-01", valid_until: "2030-01-01" });
});
it("does not silently close an approved source period when a new draft overlaps it", () => {
  show(routing({ state: "draft", revision: 2, valid_from: "2027-06-01", valid_until: "2029-01-01",
    source: { id: "source", code: "RTG-000001", revision: 1, valid_from: "2027-01-01", valid_until: "2028-01-01" } }));
  expect(screen.getByRole("button", { name: "Soumettre" })).toBeDisabled();
  expect(screen.getByRole("alert")).toHaveTextContent(/aucun remplacement automatique/);
});
it("requires a rejection reason and exposes explicit server-refusal recovery", () => {
  const { action, refresh } = show(routing(), "reviewer", "Poste modifié");
  expect(screen.getByRole("button", { name: "Rejeter" })).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Motif"), { target: { value: "Corriger le poste" } });
  fireEvent.click(screen.getByRole("button", { name: "Rejeter" }));
  expect(action).toHaveBeenCalledWith("reject", { id: "routing", row_version: 3, reason: "Corriger le poste" });
  fireEvent.click(screen.getByRole("button", { name: "Recharger la gamme" }));
  expect(refresh).toHaveBeenCalledOnce();
});
it("restores focus to the initiating button when the controlled review closes", async () => {
  function Harness() {
    const [open, setOpen] = useState(false); const origin = useRef<HTMLButtonElement | null>(null);
    return <><button ref={origin} onClick={() => setOpen(true)}>Valider la gamme</button>{open && <ProductionRoutingReview routing={routing()} context={context}
      pending={false} error="" returnFocusRef={origin} onClose={() => setOpen(false)} onRefresh={vi.fn()} onAction={vi.fn()} />}</>;
  }
  render(<Harness />); const trigger = screen.getByRole("button", { name: "Valider la gamme" });
  fireEvent.click(trigger); fireEvent.click(screen.getByRole("button", { name: "Fermer" }));
  await waitFor(() => expect(trigger).toHaveFocus());
});
