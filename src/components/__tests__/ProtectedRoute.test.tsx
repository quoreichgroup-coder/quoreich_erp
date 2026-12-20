import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import { ProtectedRoute } from "../ProtectedRoute";
import { ApiHttpError } from "@/api/client";

const state = vi.hoisted(() => ({ error: null as Error | null, refetch: vi.fn(), business: vi.fn() }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "test-user" }, loading: false }) }));
vi.mock("@tanstack/react-query", () => ({ useQuery: () => ({ data: null, isSuccess: false, isLoading: false, error: state.error, refetch: state.refetch }) }));
vi.mock("@/components/CompanySetupGate", () => ({ CompanySetupGate: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("@/components/ModuleAccessGate", () => ({ ModuleAccessGate: ({ children }: { children: React.ReactNode }) => children }));
function Business() { state.business(); return <p>Business</p>; }
function show() { render(<MemoryRouter initialEntries={["/production"]}><Routes>
  <Route path="/production" element={<ProtectedRoute><Business /></ProtectedRoute>} />
  <Route path="/login" element={<p>Login destination</p>} />
</Routes></MemoryRouter>); }
beforeEach(() => { state.error = null; vi.clearAllMocks(); });
it("offers direct sign-in recovery for a refused API session before any business data mounts", () => {
  state.error = new ApiHttpError(401, "Session refused"); show();
  expect(screen.getByRole("alert")).toHaveTextContent("Votre session n’est plus reconnue par le serveur");
  expect(screen.queryByRole("button", { name: "Réessayer" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("link", { name: "Se reconnecter" }));
  expect(screen.getByText("Login destination")).toBeInTheDocument();
  expect(state.business).not.toHaveBeenCalled(); expect(state.refetch).not.toHaveBeenCalled();
});
it("keeps explicit retry for server failures without mistaking them for session expiry", () => {
  state.error = new ApiHttpError(503, "Unavailable"); show();
  expect(screen.getByRole("alert")).toHaveTextContent("Configuration de l’entreprise indisponible");
  expect(screen.queryByRole("link", { name: "Se reconnecter" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Réessayer" }));
  expect(state.refetch).toHaveBeenCalledOnce(); expect(state.business).not.toHaveBeenCalled();
});
