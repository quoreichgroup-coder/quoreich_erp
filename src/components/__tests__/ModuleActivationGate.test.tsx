import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import { ModuleAccessGate } from "@/components/ModuleAccessGate";

const state = vi.hoisted(() => ({ active: [] as string[], pending: false, error: false, mounted: vi.fn(), refetch: vi.fn() }));
vi.mock("@/hooks/use-my-access", () => ({ useMyAccess: () => ({ isPending: false, isSuccess: true, data: { roles: ["admin"], permissions: [] } }) }));
vi.mock("@/hooks/use-active-modules", () => ({ useActiveModules: () => ({ data: state.active, isPending: state.pending, isSuccess: !state.pending && !state.error, isError: state.error, refetch: state.refetch }) }));
function Business() { state.mounted(); return <p>Business queries mounted</p>; }
function show(path = "/sales") { return render(<MemoryRouter initialEntries={[path]}><ModuleAccessGate><Business /></ModuleAccessGate></MemoryRouter>); }
beforeEach(() => { state.active = []; state.pending = false; state.error = false; vi.clearAllMocks(); });

it("does not mount inactive business routes even for an administrator", () => {
  show();
  expect(state.mounted).not.toHaveBeenCalled();
  expect(screen.getByText("Ce module n’est pas activé")).toBeInTheDocument();
});
it("does not expose a business page while activation is being read", () => {
  state.pending = true; show();
  expect(state.mounted).not.toHaveBeenCalled();
  expect(screen.getByRole("status")).toBeInTheDocument();
});
it("fails closed on activation read failure and exposes explicit recovery", () => {
  state.error = true; show();
  expect(state.mounted).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Réessayer" })).toBeInTheDocument();
});
it("allows an active module after the existing permission check", () => {
  state.active = ["GL", "AR", "Sales"]; show();
  expect(screen.getByText("Business queries mounted")).toBeInTheDocument();
});
it("keeps company administration reachable with no active business modules", () => {
  show("/admin/modules");
  expect(screen.getByText("Business queries mounted")).toBeInTheDocument();
});
