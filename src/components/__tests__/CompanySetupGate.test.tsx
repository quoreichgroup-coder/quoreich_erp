import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import { CompanySetupGate } from "@/components/CompanySetupGate";

const state = vi.hoisted(() => ({ status: "in_progress", admin: true, pending: false, error: false, business: vi.fn() }));
vi.mock("@/hooks/use-company-setup", () => ({ useCompanySetup: () => ({ isPending: state.pending, isSuccess: !state.pending && !state.error,
  data: { status: state.status, is_admin: state.admin }, refetch: vi.fn() }) }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ signOut: vi.fn() }) }));
function Business() { state.business(); return <p>Business mounted</p>; }
function show() { render(<MemoryRouter initialEntries={["/sales"]}><Routes>
  <Route path="/sales" element={<CompanySetupGate><Business /></CompanySetupGate>} />
  <Route path="/onboarding" element={<p>Wizard destination</p>} />
</Routes></MemoryRouter>); }
beforeEach(() => { state.status = "in_progress"; state.admin = true; state.pending = false; state.error = false; vi.clearAllMocks(); });
it("redirects an unfinished administrator before business data mounts", () => { show(); expect(screen.getByText("Wizard destination")).toBeInTheDocument(); expect(state.business).not.toHaveBeenCalled(); });
it("shows a waiting screen for an unfinished company member", () => { state.admin = false; show(); expect(screen.getByText("Configuration en cours")).toBeInTheDocument(); expect(state.business).not.toHaveBeenCalled(); });
it("does not mistake a failed setup read for an existing configured company", () => { state.error = true; show(); expect(screen.getByText("Configuration de l’entreprise indisponible")).toBeInTheDocument(); expect(screen.getByRole("button", { name: "Réessayer" })).toBeInTheDocument(); expect(state.business).not.toHaveBeenCalled(); });
it("waits for company setup rather than mounting the requested page", () => { state.pending = true; show(); expect(screen.getByRole("status")).toBeInTheDocument(); expect(state.business).not.toHaveBeenCalled(); });
it("lets a completed company proceed to the module permission gate", () => { state.status = "complete"; show(); expect(state.business).toHaveBeenCalled(); });
