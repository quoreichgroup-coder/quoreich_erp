import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import EmailLink from "../EmailLink";

const verifyOtp = vi.hoisted(() => vi.fn());
const api = vi.hoisted(() => ({ enabled: false }));
vi.mock("@/api/client", () => ({ isApiEnabled: () => api.enabled }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { auth: { verifyOtp } } }));
vi.mock("@/components/AuthShell", () => ({ AuthShell: ({ children }: { children: React.ReactNode }) => children }));

function open(hash: string) {
  window.history.replaceState(null, "", `/email-link${hash}`);
  render(<MemoryRouter initialEntries={["/email-link"]}><Routes>
    <Route path="/email-link" element={<EmailLink />} />
    <Route path="/reset-password" element={<p>Reset destination</p>} />
    <Route path="/" element={<p>Home</p>} />
  </Routes></MemoryRouter>);
}
beforeEach(() => { verifyOtp.mockReset(); api.enabled = false; });

it("uses the link only when the person asks, then removes it from the address", async () => {
  verifyOtp.mockResolvedValue({ data: { session: {} }, error: null });
  open("#type=recovery&token_hash=secret-token");
  expect(screen.getByRole("heading", { name: "Mot de passe oublié" })).toBeInTheDocument();
  expect(verifyOtp).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Continuer" }));
  expect(await screen.findByText("Reset destination")).toBeInTheDocument();
  expect(verifyOtp).toHaveBeenCalledWith({ type: "recovery", token_hash: "secret-token" });
  expect(window.location.hash).toBe("");
});
it("confirms an address without opening a session", async () => {
  verifyOtp.mockResolvedValue({ data: { session: null }, error: null });
  open("#type=signup&token_hash=t");
  fireEvent.click(screen.getByRole("button", { name: "Confirmer mon adresse" }));
  expect(await screen.findByRole("heading", { name: "Adresse confirmée" })).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Se connecter" })).toHaveAttribute("href", "/login");
});
it("on site, needs the password chosen at sign-up and keeps the link after a wrong one", async () => {
  api.enabled = true;
  verifyOtp.mockResolvedValueOnce({ data: {}, error: { code: "invalid_credentials" } }).mockResolvedValue({ data: { session: {} }, error: null });
  open("#type=signup&token_hash=t");
  fireEvent.change(screen.getByLabelText("Mot de passe choisi à l’inscription"), { target: { value: "ma phrase" } });
  fireEvent.click(screen.getByRole("button", { name: "Confirmer mon adresse" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("si vous n’avez pas créé ce compte");
  fireEvent.click(screen.getByRole("button", { name: "Confirmer mon adresse" }));
  expect(await screen.findByText("Home")).toBeInTheDocument();
  expect(verifyOtp).toHaveBeenLastCalledWith({ type: "signup", token_hash: "t", password: "ma phrase" });
});
it("offers a new link when this one has expired, and keeps it for another try when the server is away", async () => {
  verifyOtp.mockRejectedValueOnce(new Error("network")).mockResolvedValue({ data: {}, error: { code: "otp_expired" } });
  open("#type=recovery&token_hash=t");
  fireEvent.click(screen.getByRole("button", { name: "Continuer" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Connexion au service impossible");
  fireEvent.click(screen.getByRole("button", { name: "Continuer" }));
  expect(await screen.findByRole("heading", { name: "Ce lien ne peut plus servir" })).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Demander un nouveau lien" })).toHaveAttribute("href", "/login?mode=forgot");
});
it("refuses an incomplete or unknown link without calling the server", () => {
  open("#type=invite&token_hash=t");
  expect(screen.getByRole("heading", { name: "Ce lien ne peut plus servir" })).toBeInTheDocument();
  expect(verifyOtp).not.toHaveBeenCalled();
});
