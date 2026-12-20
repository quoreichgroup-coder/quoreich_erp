import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import CompanyHome from "@/pages/CompanyHome";

const state = vi.hoisted(() => ({ active: [] as string[], roles: ["admin"], permissions: [] as string[], finance: vi.fn(), error: false, pending: false, refetch: vi.fn() }));
vi.mock("@/hooks/use-active-modules", () => ({ useActiveModules: () => ({ isSuccess: !state.error && !state.pending, isPending: state.pending, data: state.active, refetch: state.refetch }) }));
vi.mock("@/hooks/use-my-access", () => ({ useMyAccess: () => ({ isSuccess: true, data: { roles: state.roles, permissions: state.permissions } }) }));
vi.mock("@/components/PageShell", () => ({ PageShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));
vi.mock("@/pages/Index", () => ({ default: () => { state.finance(); return <p>Financial dashboard mounted</p>; } }));
beforeEach(() => { state.active = []; state.roles = ["admin"]; state.permissions = []; state.error = false; state.pending = false; vi.clearAllMocks(); });
function show() { return render(<MemoryRouter><CompanyHome /></MemoryRouter>); }
it("shows company startup without mounting financial queries when no modules are active", () => {
  show(); expect(screen.getByText("Votre entreprise est créée")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Configurer mes modules" })).toHaveAttribute("href", "/admin/modules");
  expect(state.finance).not.toHaveBeenCalled();
});
it("only links active modules allowed by the member permissions", () => {
  state.active = ["GL", "AR", "Sales"]; state.roles = []; state.permissions = ["sales.view"]; show();
  expect(screen.getByRole("link", { name: /Ouvrir.*vente/i })).toHaveAttribute("href", "/sales");
  expect(screen.queryByRole("link", { name: "Configurer mes modules" })).not.toBeInTheDocument();
  expect(state.finance).not.toHaveBeenCalled();
});
it("exposes a failed activation read instead of presenting an empty workspace", () => {
  state.error = true; show();
  expect(screen.getByText("Impossible de vérifier les modules activés")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Réessayer" })).toBeInTheDocument();
  expect(screen.queryByText("Aucun module métier accessible pour le moment.")).not.toBeInTheDocument();
  expect(state.finance).not.toHaveBeenCalled();
});
it("shows an activated Production module to an authorized member", () => {
  state.active = ["Production", "Inventory", "GL"];
  state.roles = []; state.permissions = ["production.read"];
  show();
  expect(screen.getByRole("link", { name: "Ouvrir Production" })).toHaveAttribute("href", "/production");
  expect(state.finance).not.toHaveBeenCalled();
});
it("does not expose Production merely because its dependency is active", () => {
  state.active = ["Inventory", "GL"]; state.roles = []; state.permissions = ["production.read"];
  show();
  expect(screen.queryByRole("link", { name: "Ouvrir Production" })).not.toBeInTheDocument();
});
