import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import { ProtectedRoute } from "../ProtectedRoute";
import { ApiHttpError } from "@/api/client";

const state = vi.hoisted(() => ({ error: null as Error | null, profile: null as Record<string, unknown> | null, refetch: vi.fn(), business: vi.fn(), signOut: vi.fn(),
  auth: { user: { id: "test-user" } as { id: string } | null, loading: false, recovery: false, mustChangePassword: false } }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ ...state.auth, signOut: state.signOut }) }));
vi.mock("@tanstack/react-query", async importOriginal => ({ ...await importOriginal<object>(), useQuery: () => ({ data: state.profile, isSuccess: state.profile !== null, isLoading: false, error: state.error, refetch: state.refetch }) }));
vi.mock("@/components/CompanySetupGate", () => ({ CompanySetupGate: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("@/components/ModuleAccessGate", () => ({ ModuleAccessGate: ({ children }: { children: React.ReactNode }) => children }));
function Business() { state.business(); return <p>Business</p>; }
vi.mock("@/components/MfaScreen", () => ({ default: ({ status }: { status: { enrolled: boolean } }) => <p>{status.enrolled ? "Code screen" : "Enrol screen"}</p>, MfaFirst: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("@/components/ChangePasswordForm", () => ({ ChangePasswordForm: () => <p>Change form</p> }));
vi.mock("@/components/AuthShell", () => ({ AuthShell: ({ children }: { children: React.ReactNode }) => children }));
function LoginPage() { return <p>Login destination {(useLocation().state as { from?: string } | null)?.from}</p>; }
function show() { render(<MemoryRouter initialEntries={["/production?tab=orders"]}><Routes>
  <Route path="/production" element={<ProtectedRoute><Business /></ProtectedRoute>} />
  <Route path="/login" element={<LoginPage />} />
  <Route path="/reset-password" element={<p>Reset destination</p>} />
</Routes></MemoryRouter>); }
beforeEach(() => { state.error = null; state.profile = null; state.auth = { user: { id: "test-user" }, loading: false, recovery: false, mustChangePassword: false }; vi.clearAllMocks(); state.signOut.mockResolvedValue(undefined); });
it("offers direct sign-in recovery for a refused API session before any business data mounts", async () => {
  state.error = new ApiHttpError(401, "Session refused"); show();
  expect(screen.getByRole("alert")).toHaveTextContent("Votre session n’est plus reconnue par le serveur");
  expect(screen.queryByRole("button", { name: "Réessayer" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Se reconnecter" }));
  expect(await screen.findByText("Login destination /production?tab=orders")).toBeInTheDocument();
  expect(state.signOut).toHaveBeenCalledWith("local");
  expect(state.business).not.toHaveBeenCalled(); expect(state.refetch).not.toHaveBeenCalled();
});
it("keeps explicit retry for server failures without mistaking them for session expiry", () => {
  state.error = new ApiHttpError(503, "Unavailable"); show();
  expect(screen.getByRole("alert")).toHaveTextContent("Configuration de l’entreprise indisponible");
  expect(screen.queryByRole("button", { name: "Se reconnecter" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Réessayer" }));
  expect(state.refetch).toHaveBeenCalledOnce(); expect(state.business).not.toHaveBeenCalled();
});
it("remembers the requested page when no one is signed in", () => {
  state.auth.user = null; show();
  expect(screen.getByText("Login destination /production?tab=orders")).toBeInTheDocument();
});
it("opens nothing but the password form after a recovery link or with a provisional password", async () => {
  state.auth.recovery = true; show();
  await waitFor(() => expect(screen.getByText("Reset destination")).toBeInTheDocument());
  state.auth.recovery = false; state.auth.mustChangePassword = true; show();
  expect(await screen.findByRole("heading", { name: "Choisissez votre mot de passe" })).toBeInTheDocument();
  expect(screen.getByText("Change form")).toBeInTheDocument();
  expect(state.business).not.toHaveBeenCalled();
});
it.each([
  ["a code is due", { enabled: true, enrolled: true, required: false, blocked: true }, "Code screen"],
  ["an app must be registered", { enabled: true, enrolled: false, required: true, blocked: true }, "Enrol screen"],
  ["the app was just removed but the company requires one", { enabled: true, enrolled: false, required: true, blocked: false }, "Enrol screen"],
])("mounts no business page while %s", async (_case, mfa, screenText) => {
  state.profile = { tenant_id: "t", mfa }; show();
  expect(await screen.findByText(screenText)).toBeInTheDocument();
  expect(state.business).not.toHaveBeenCalled();
});
it.each([
  ["the code was given", { enabled: true, enrolled: true, required: true, blocked: false }],
  ["nothing is required", { enabled: true, enrolled: false, required: false, blocked: false }],
  ["the installation has it turned off", { enabled: false, enrolled: false, required: true, blocked: false }],
  ["the database is not up to date yet", null],
])("opens the page once %s", async (_case, mfa) => {
  state.profile = { tenant_id: "t", mfa }; show();
  expect(await screen.findByText("Business")).toBeInTheDocument();
});
