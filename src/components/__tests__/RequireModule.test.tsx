import { MemoryRouter } from "react-router-dom";
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { RequireModule } from "@/components/RequireModule";

const mocks = vi.hoisted(() => ({ modules: [] as string[], roles: ["admin"] }));
vi.mock("@/hooks/use-active-modules", () => ({
  useActiveModules: () => ({ data: mocks.modules, isPending: false, isSuccess: true, refetch: vi.fn() }),
}));
vi.mock("@/hooks/use-my-access", () => ({ useMyAccess: () => ({ data: { roles: mocks.roles, permissions: [] } }) }));

const ui = () => render(<MemoryRouter><RequireModule module="Reporting"><p>États SYSCOHADA</p></RequireModule></MemoryRouter>);

describe("RequireModule (anomalie A4)", () => {
  beforeEach(() => { mocks.modules = ["GL"]; mocks.roles = ["admin"]; });

  it("nomme le module à activer au lieu d'afficher le panneau", () => {
    ui();
    expect(screen.queryByText("États SYSCOHADA")).toBeNull();
    expect(screen.getByTestId("module-required")).toHaveTextContent("Centre de rapports");
    expect(screen.getByRole("link", { name: "Configurer mes modules" })).toHaveAttribute("href", "/admin/modules");
  });

  it("n'offre le lien d'activation qu'à l'administrateur", () => {
    mocks.roles = ["accountant"];
    ui();
    expect(screen.getByTestId("module-required")).toHaveTextContent("Centre de rapports");
    expect(screen.queryByRole("link", { name: "Configurer mes modules" })).toBeNull();
  });

  it("affiche le panneau quand le module est actif", () => {
    mocks.modules = ["GL", "Reporting"];
    ui();
    expect(screen.getByText("États SYSCOHADA")).toBeInTheDocument();
    expect(screen.queryByTestId("module-required")).toBeNull();
  });
});
