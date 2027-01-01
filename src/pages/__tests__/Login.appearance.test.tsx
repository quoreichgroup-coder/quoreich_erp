import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { AppearanceProvider } from "@/contexts/AppearanceContext";
import Login from "../Login";

const auth = vi.hoisted(() => ({ signIn: vi.fn(), signUp: vi.fn(), resetPassword: vi.fn() }));
const settings = vi.hoisted(() => ({ openSignup: true, emailRecovery: true, passwordMinLength: 12 }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => auth }));
vi.mock("@/hooks/use-auth-settings", () => ({ useAuthSettings: () => settings }));

function showLogin(entry: string | { pathname: string; state: unknown } = "/login") {
  return render(<AppearanceProvider><MemoryRouter initialEntries={[entry]}><Routes>
    <Route path="/login" element={<Login />} />
    <Route path="/receivables/transactions" element={<h1>Factures</h1>} />
    <Route path="/" element={<h1>Espace de gestion</h1>} />
  </Routes></MemoryRouter></AppearanceProvider>);
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  Object.assign(settings, { openSignup: true, emailRecovery: true, passwordMinLength: 12 });
  document.documentElement.classList.remove("dark", "light");
  vi.resetAllMocks();
  auth.signIn.mockResolvedValue({ error: null });
  auth.signUp.mockResolvedValue({ error: null, signedIn: false });
  auth.resetPassword.mockResolvedValue({ error: null });
});
afterEach(cleanup);

it("conserve les champs d’inscription quand on change le thème puis utilise le même appel d’inscription", async () => {
  const user = userEvent.setup();
  showLogin();
  await user.click(screen.getByRole("button", { name: "Créer un compte" }));
  await user.type(await screen.findByLabelText("Nom complet"), "Aïcha Diallo");
  await user.type(screen.getByLabelText("Email professionnel"), "aicha@example.test");
  await user.type(screen.getByLabelText("Mot de passe", { exact: true }), "mangue-baobab-7");
  await user.click(screen.getByRole("button", { name: "Apparence" }));
  const dialog = await screen.findByRole("dialog");
  await user.click(within(dialog).getByRole("radio", { name: "Clair" }));
  await user.click(within(dialog).getByRole("button", { name: "Terminer" }));
  expect(screen.getByLabelText("Nom complet")).toHaveValue("Aïcha Diallo");
  expect(screen.getByLabelText("Email professionnel")).toHaveValue("aicha@example.test");
  expect(screen.getByLabelText("Mot de passe", { exact: true })).toHaveValue("mangue-baobab-7");
  await user.click(screen.getByRole("button", { name: "Créer le compte" }));
  expect(auth.signUp).toHaveBeenCalledExactlyOnceWith("aicha@example.test", "mangue-baobab-7", "Aïcha Diallo");
  expect(await screen.findByRole("status")).toHaveTextContent("Vérifiez votre email");
  expect(screen.getByLabelText("Mot de passe", { exact: true })).toHaveValue("");
});

it("affiche une erreur neutre de connexion et permet de corriger le mot de passe", async () => {
  const user = userEvent.setup();
  auth.signIn.mockResolvedValueOnce({ error: { code: "invalid_credentials", message: "Invalid login credentials" } });
  showLogin();
  await user.type(screen.getByLabelText("Email professionnel"), "aicha@example.test");
  await user.type(screen.getByLabelText("Mot de passe", { exact: true }), "wrong-password");
  await user.click(screen.getByRole("button", { name: "Se connecter" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Email ou mot de passe incorrect");
  await user.clear(screen.getByLabelText("Mot de passe", { exact: true }));
  await user.type(screen.getByLabelText("Mot de passe", { exact: true }), "correct-password");
  await user.click(screen.getByRole("button", { name: "Se connecter" }));
  expect(await screen.findByRole("heading", { name: "Espace de gestion" })).toBeInTheDocument();
});

it("récupère après une erreur réseau inattendue et conserve l’email pour la récupération", async () => {
  const user = userEvent.setup();
  auth.signIn.mockRejectedValueOnce(new Error("network unavailable"));
  showLogin();
  await user.type(screen.getByLabelText("Email professionnel"), "aicha@example.test");
  await user.type(screen.getByLabelText("Mot de passe", { exact: true }), "mangue-baobab-7");
  await user.click(screen.getByRole("button", { name: "Se connecter" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Réessayez");
  expect(screen.getByRole("button", { name: "Se connecter" })).toBeEnabled();
  await user.click(screen.getByRole("button", { name: "Mot de passe oublié ?" }));
  await user.click(screen.getByRole("button", { name: "Envoyer le lien" }));
  expect(auth.resetPassword).toHaveBeenCalledExactlyOnceWith("aicha@example.test");
  expect(await screen.findByRole("status")).toHaveTextContent("Si un compte existe pour cette adresse");
});

it("restaure le thème après un nouveau montage sans stocker les identifiants", async () => {
  const user = userEvent.setup();
  const view = showLogin();
  await user.click(screen.getByRole("button", { name: "Apparence" }));
  const dialog = await screen.findByRole("dialog");
  await user.click(within(dialog).getByRole("radio", { name: "Sombre" }));
  await user.click(within(dialog).getByRole("button", { name: "Terminer" }));
  await waitFor(() => expect(document.documentElement).toHaveClass("dark"));
  view.unmount();
  showLogin();
  await user.click(screen.getByRole("button", { name: "Apparence" }));
  expect(await screen.findByRole("radio", { name: "Sombre" })).toBeChecked();
  expect(Object.keys(localStorage).sort()).toEqual(["qerp-theme"]);
});

it("ouvre directement l’espace quand l’inscription connecte le compte (sur site, sans e-mail de confirmation)", async () => {
  const user = userEvent.setup();
  auth.signUp.mockResolvedValue({ error: null, signedIn: true });
  showLogin();
  await user.click(screen.getByRole("button", { name: "Créer un compte" }));
  await user.type(await screen.findByLabelText("Nom complet"), "Aïcha Diallo");
  await user.type(screen.getByLabelText("Email professionnel"), "aicha@example.test");
  await user.type(screen.getByLabelText("Mot de passe", { exact: true }), "mangue-baobab-7");
  await user.click(screen.getByRole("button", { name: "Créer le compte" }));
  expect(await screen.findByRole("heading", { name: "Espace de gestion" })).toBeInTheDocument();
  expect(screen.queryByText(/Vérifiez votre email/)).toBeNull();
});

const signInAs = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.type(screen.getByLabelText("Email professionnel"), "aicha@example.test");
  await user.type(screen.getByLabelText("Mot de passe", { exact: true }), "un-mot-de-passe");
  await user.click(screen.getByRole("button", { name: "Se connecter" }));
};

it("rouvre la page demandée après la connexion, jamais une adresse externe", async () => {
  const user = userEvent.setup();
  const view = showLogin({ pathname: "/login", state: { from: "/receivables/transactions?tab=invoices" } });
  await signInAs(user);
  expect(await screen.findByRole("heading", { name: "Factures" })).toBeInTheDocument();
  view.unmount();
  showLogin({ pathname: "/login", state: { from: "//malveillant.example" } });
  await signInAs(user);
  expect(await screen.findByRole("heading", { name: "Espace de gestion" })).toBeInTheDocument();
});

it("traduit les refus du serveur au lieu d’afficher son texte", async () => {
  const user = userEvent.setup();
  auth.signIn.mockResolvedValueOnce({ error: { code: "over_request_rate_limit", message: "Request rate limit reached" } });
  showLogin();
  await signInAs(user);
  expect(await screen.findByRole("alert")).toHaveTextContent("Trop de tentatives");
  auth.signIn.mockResolvedValueOnce({ error: { code: "code_inconnu", message: "Database error querying schema" } });
  await user.click(screen.getByRole("button", { name: "Se connecter" }));
  await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("L’opération n’a pas abouti"));
  expect(screen.queryByText(/Database/)).toBeNull();
});

it("refuse un mot de passe facile à deviner avant tout appel au serveur", async () => {
  const user = userEvent.setup();
  showLogin();
  await user.click(screen.getByRole("button", { name: "Créer un compte" }));
  await user.type(await screen.findByLabelText("Nom complet"), "Aïcha Diallo");
  await user.type(screen.getByLabelText("Email professionnel"), "aicha@example.test");
  await user.type(screen.getByLabelText("Mot de passe", { exact: true }), "Bienvenue2026!");
  await user.click(screen.getByRole("button", { name: "Créer le compte" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("trop facile à deviner");
  expect(auth.signUp).not.toHaveBeenCalled();
});

it("sur site : code d’invitation demandé, et aucun e-mail promis pour un oubli", async () => {
  const user = userEvent.setup();
  Object.assign(settings, { openSignup: false, emailRecovery: false });
  auth.signUp.mockResolvedValue({ error: null, signedIn: true });
  showLogin("/login?mode=forgot");
  expect(screen.getByText(/mot de passe provisoire à l’administrateur/)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Envoyer le lien" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Se connecter" }));
  await user.click(screen.getByRole("button", { name: "Créer un compte" }));
  await user.type(screen.getByLabelText("Code d’invitation"), "AAAA-BBBB-CCCC-0001");
  await user.type(await screen.findByLabelText("Nom complet"), "Aïcha Diallo");
  await user.type(screen.getByLabelText("Email professionnel"), "aicha@example.test");
  await user.type(screen.getByLabelText("Mot de passe", { exact: true }), "mangue-baobab-7");
  await user.click(screen.getByRole("button", { name: "Créer le compte" }));
  expect(auth.signUp).toHaveBeenCalledExactlyOnceWith("aicha@example.test", "mangue-baobab-7", "Aïcha Diallo", "AAAA-BBBB-CCCC-0001");
  expect(sessionStorage.getItem("qerp-invitation")).toBe("AAAA-BBBB-CCCC-0001");
});

it("reste sobre : aide pour la personne bloquée, liens et version seulement s’ils sont fournis", async () => {
  const view = showLogin();
  expect(screen.getByText(/Contactez l’administrateur de votre société/)).toBeInTheDocument();
  expect(screen.queryByRole("link")).toBeNull();
  view.unmount();
  vi.stubEnv("VITE_QERP_SUPPORT_URL", "mailto:aide@exemple.test");
  vi.stubEnv("VITE_QERP_PRIVACY_URL", "javascript:alert(1)");
  vi.stubEnv("VITE_QERP_VERSION", "v1.2.3");
  vi.resetModules();
  const { AuthShell } = await import("@/components/AuthShell");
  render(<AuthShell>contenu</AuthShell>);
  expect(screen.getByRole("link", { name: "Assistance" })).toHaveAttribute("href", "mailto:aide@exemple.test");
  expect(screen.queryByRole("link", { name: "Confidentialité" })).toBeNull();
  expect(screen.getByText(/QERP v1\.2\.3/)).toBeInTheDocument();
  vi.unstubAllEnvs();
});
