import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { ChangePasswordForm } from "../ChangePasswordForm";

const auth = vi.hoisted(() => ({ user: { email: "aicha.diallo@example.test" }, changePassword: vi.fn() }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => auth }));
vi.mock("@/hooks/use-auth-settings", () => ({ useAuthSettings: () => ({ openSignup: true, emailRecovery: true, passwordMinLength: 12 }) }));
beforeEach(() => { auth.changePassword.mockReset().mockResolvedValue({ error: null }); });

async function fill(user: ReturnType<typeof userEvent.setup>, next: string, confirm = next) {
  await user.clear(screen.getByLabelText("Nouveau mot de passe", { selector: "input" }));
  await user.type(screen.getByLabelText("Nouveau mot de passe", { selector: "input" }), next);
  await user.clear(screen.getByLabelText("Confirmer le mot de passe"));
  await user.type(screen.getByLabelText("Confirmer le mot de passe"), confirm);
  await user.click(screen.getByRole("button", { name: "Mettre à jour le mot de passe" }));
}

it("exige le mot de passe actuel, contrôle la règle et la confirmation, puis traduit le refus", async () => {
  const user = userEvent.setup();
  const done = vi.fn();
  render(<ChangePasswordForm onDone={done} />);
  await user.type(screen.getByLabelText("Mot de passe actuel"), "ancien");
  await fill(user, "aicha.diallo-2026");
  expect(screen.getByRole("alert")).toHaveTextContent("ne doit pas contenir votre adresse");
  await fill(user, "mangue-baobab-7", "mangue-baobab-8");
  expect(screen.getByRole("alert")).toHaveTextContent("ne correspondent pas");
  expect(auth.changePassword).not.toHaveBeenCalled();
  auth.changePassword.mockResolvedValueOnce({ error: { code: "current_password_invalid", message: "Invalid" } });
  await fill(user, "mangue-baobab-7");
  expect(await screen.findByRole("alert")).toHaveTextContent("Le mot de passe actuel est incorrect");
  await fill(user, "mangue-baobab-7");
  expect(auth.changePassword).toHaveBeenLastCalledWith("mangue-baobab-7", "ancien");
  expect(done).toHaveBeenCalledOnce();
});

it("après un lien reçu par e-mail, ne demande pas le mot de passe actuel", async () => {
  const user = userEvent.setup();
  render(<ChangePasswordForm mode="recovery" onDone={vi.fn()} />);
  expect(screen.queryByLabelText("Mot de passe actuel")).toBeNull();
  await fill(user, "mangue-baobab-7");
  expect(auth.changePassword).toHaveBeenCalledWith("mangue-baobab-7", undefined);
});
