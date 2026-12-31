import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MfaChallenge } from "../MfaChallenge";
import { MfaEnroll } from "../MfaEnroll";
import MfaScreen, { MfaFirst } from "../MfaScreen";
import { MfaSection } from "../MfaSection";
import { SecuritySettingsPanel } from "../SecuritySettingsPanel";
import { digits, type MfaStatus } from "@/lib/mfa";

const mfa = vi.hoisted(() => ({ challengeAndVerify: vi.fn(), listFactors: vi.fn(), unenroll: vi.fn(), enroll: vi.fn() }));
const auth = vi.hoisted(() => ({ refreshSession: vi.fn(), signOut: vi.fn() }));
const rpc = vi.hoisted(() => vi.fn());
const confirm = vi.hoisted(() => vi.fn());
vi.mock("@/integrations/supabase/client", () => ({ supabase: { auth: { mfa, refreshSession: auth.refreshSession } } }));
vi.mock("@/api/rpc", () => ({ moduleRpc: rpc }));
vi.mock("@/lib/app-dialogs", () => ({ appConfirm: confirm }));
vi.mock("@/components/AuthShell", () => ({ AuthShell: ({ children }: { children: ReactNode }) => children }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "u1" }, signOut: auth.signOut }), useOptionalAuth: () => ({ user: { id: "u1" } }) }));
vi.mock("@/hooks/use-my-access", () => ({ useMyAccess: () => ({ data: { roles: ["admin"], permissions: ["security.settings"] } }) }));
vi.mock("qrcode", () => ({ default: { toDataURL: async () => "data:image/png;base64,AAAA" } }));

const CODES = Array.from({ length: 10 }, (_, i) => `AAAA-BBBB-CCCC-DDD${"ABCDEFGHJK"[i]}`);
const status = (s: Partial<MfaStatus>): MfaStatus => ({ enabled: true, enrolled: false, required: true, blocked: true, fresh: true, factor_id: null, codes_left: 0, ...s });
const replies: Record<string, unknown> = {};
const wrap = (node: ReactNode) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{node}</QueryClientProvider>);
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

beforeEach(() => {
  vi.clearAllMocks();
  for (const k of Object.keys(replies)) delete replies[k];
  rpc.mockImplementation(async (_m: string, name: string) => name in replies ? { data: replies[name], error: null } : { data: null, error: { message: "refus", code: "42501" } });
  mfa.listFactors.mockResolvedValue({ data: { all: [{ id: "vieux", status: "unverified" }, { id: "sûr", status: "verified" }] }, error: null });
  mfa.unenroll.mockResolvedValue({ error: null });
  mfa.enroll.mockResolvedValue({ data: { id: "f1", totp: { secret: "ABCDEFGH", uri: "otpauth://totp/QERP:x" } }, error: null });
  mfa.challengeAndVerify.mockResolvedValue({ error: null });
  auth.refreshSession.mockResolvedValue({ error: null });
  confirm.mockResolvedValue(true);
});

describe("code demandé après le mot de passe", () => {
  it("garde les chiffres d'un code collé, et n'en accepte pas un incomplet", async () => {
    expect(digits(" 123 456 ")).toBe("123456");
    const done = vi.fn();
    render(<MfaChallenge factorId="f1" onDone={done} />);
    type("Code à 6 chiffres", "123");
    fireEvent.click(screen.getByRole("button", { name: "Continuer" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("6 chiffres");
    expect(mfa.challengeAndVerify).not.toHaveBeenCalled();
    type("Code à 6 chiffres", "123 456");
    fireEvent.click(screen.getByRole("button", { name: "Continuer" }));
    await waitFor(() => expect(done).toHaveBeenCalledOnce());
    expect(mfa.challengeAndVerify).toHaveBeenCalledWith({ factorId: "f1", code: "123456" });
  });

  it("dit un code refusé dans la langue de l'écran, sans le texte du serveur", async () => {
    mfa.challengeAndVerify.mockResolvedValue({ error: { code: "mfa_verification_failed", message: "Invalid TOTP code entered" } });
    const done = vi.fn();
    render(<MfaChallenge factorId="f1" onDone={done} />);
    type("Code à 6 chiffres", "000000");
    fireEvent.click(screen.getByRole("button", { name: "Continuer" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Code incorrect ou déjà utilisé");
    expect(screen.queryByText(/Invalid TOTP/)).not.toBeInTheDocument();
    expect(done).not.toHaveBeenCalled();
  });

  it("réessaie seul quand l'adresse Internet change, puis le dit sans effacer le code", async () => {
    const changed = { error: { code: "mfa_ip_address_mismatch", message: "Challenge and verify IP addresses mismatch." } };
    const done = vi.fn();
    mfa.challengeAndVerify.mockResolvedValueOnce(changed);
    render(<MfaChallenge factorId="f1" onDone={done} />);
    type("Code à 6 chiffres", "123456");
    fireEvent.click(screen.getByRole("button", { name: "Continuer" }));
    await waitFor(() => expect(done).toHaveBeenCalledOnce(), { timeout: 3000 });
    expect(mfa.challengeAndVerify).toHaveBeenCalledTimes(2);

    mfa.challengeAndVerify.mockClear().mockResolvedValue(changed);
    fireEvent.click(screen.getByRole("button", { name: "Continuer" }));
    expect(await screen.findByRole("alert", {}, { timeout: 3000 })).toHaveTextContent("connexion Internet a changé");
    expect(mfa.challengeAndVerify).toHaveBeenCalledTimes(3);
    expect(screen.getByLabelText("Code à 6 chiffres")).toHaveValue("123456");
    expect(done).toHaveBeenCalledOnce();
  });

  it("accepte un code de secours ; pendant une réinitialisation, il retire aussi l'application", async () => {
    const done = vi.fn();
    replies.mfa_use_recovery_code = false;
    const { unmount } = render(<MfaChallenge factorId="f1" onDone={done} />);
    fireEvent.click(screen.getByRole("button", { name: /code de secours/ }));
    type("Code de secours", "AAAA-1");
    fireEvent.click(screen.getByRole("button", { name: "Continuer" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("a déjà servi");
    replies.mfa_use_recovery_code = true;
    fireEvent.click(screen.getByRole("button", { name: "Continuer" }));
    await waitFor(() => expect(done).toHaveBeenCalledOnce());
    expect(rpc).not.toHaveBeenCalledWith("identity/mfa", "mfa_disable", undefined);
    unmount();
    replies.mfa_disable = null;
    render(<MfaChallenge factorId="f1" resetting onDone={done} />);
    fireEvent.click(screen.getByRole("button", { name: /code de secours/ }));
    type("Code de secours", CODES[0]);
    fireEvent.click(screen.getByRole("button", { name: "Continuer" }));
    await waitFor(() => expect(done).toHaveBeenCalledTimes(2));
    expect(rpc).toHaveBeenCalledWith("identity/mfa", "mfa_disable", undefined);
  });
});

describe("enregistrement d'une application", () => {
  it("retire l'essai abandonné, vérifie un code, puis ne laisse sortir qu'une fois les codes de secours gardés", async () => {
    replies.mfa_generate_recovery_codes = CODES;
    const done = vi.fn();
    render(<MfaEnroll onDone={done} />);
    expect(await screen.findByAltText(/QR code/)).toHaveAttribute("src", expect.stringContaining("data:image/png"));
    expect(mfa.unenroll).toHaveBeenCalledTimes(1);
    expect(mfa.unenroll).toHaveBeenCalledWith({ factorId: "vieux" });
    expect(screen.getByTestId("mfa-secret")).toHaveTextContent("ABCD EFGH");
    type(/code à 6 chiffres affiché/, "123456");
    fireEvent.click(screen.getByRole("button", { name: "Activer" }));
    expect((await screen.findByTestId("mfa-recovery-codes")).children).toHaveLength(10);
    expect(screen.getByRole("button", { name: "Continuer" })).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Continuer" }));
    expect(done).toHaveBeenCalledOnce();
  });

  it("propose de recréer les codes si leur création échoue après l'activation", async () => {
    render(<MfaEnroll onDone={vi.fn()} />);
    await screen.findByAltText(/QR code/);
    type(/code à 6 chiffres affiché/, "123456");
    fireEvent.click(screen.getByRole("button", { name: "Activer" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("n’ont pas pu être créés");
    replies.mfa_generate_recovery_codes = CODES;
    fireEvent.click(await screen.findByRole("button", { name: "Créer mes codes de secours" }));
    expect(await screen.findByTestId("mfa-recovery-codes")).toBeInTheDocument();
    expect(mfa.challengeAndVerify).toHaveBeenCalledOnce();
  });
});

describe("écrans", () => {
  it("demande un code ou une application selon le compte, et laisse se déconnecter", async () => {
    const { unmount } = wrap(<MfaScreen status={status({ enrolled: true, factor_id: "f1" })} />);
    expect(screen.getByRole("heading", { name: "Entrez votre code" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /déconnecter|Déconnexion/i }));
    expect(auth.signOut).toHaveBeenCalledWith("local");
    unmount();
    wrap(<MfaScreen status={status({})} />);
    expect(await screen.findByRole("heading", { name: "Protégez votre compte" })).toBeInTheDocument();
  });

  it("place le code avant un changement de mot de passe imposé, seulement si le compte a une application", async () => {
    replies.mfa_status = status({ enrolled: true, factor_id: "f1" });
    const { unmount } = wrap(<MfaFirst><p>Nouveau mot de passe</p></MfaFirst>);
    expect(await screen.findByRole("heading", { name: "Entrez votre code" })).toBeInTheDocument();
    expect(screen.queryByText("Nouveau mot de passe")).not.toBeInTheDocument();
    replies.mfa_status = status({ enrolled: true, factor_id: "f1", blocked: false });
    type("Code à 6 chiffres", "123456");
    fireEvent.click(screen.getByRole("button", { name: "Continuer" }));
    expect(await screen.findByText("Nouveau mot de passe")).toBeInTheDocument();
    unmount();
    replies.mfa_status = status({});
    wrap(<MfaFirst><p>Nouveau mot de passe</p></MfaFirst>);
    expect(await screen.findByText("Nouveau mot de passe")).toBeInTheDocument();
  });

  it("sécurité du compte : une application exigée se remplace mais ne se désactive pas", async () => {
    replies.mfa_status = status({ enrolled: true, blocked: false, factor_id: "f1", codes_left: 2 });
    const { unmount } = wrap(<MfaSection />);
    expect(await screen.findByText("2 codes de secours restants")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Changer de téléphone" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Désactiver" })).not.toBeInTheDocument();
    // Code donné il y a longtemps : il est redemandé avant de créer de nouveaux codes.
    replies.mfa_status = status({ enrolled: true, blocked: false, fresh: false, factor_id: "f1", codes_left: 2 });
    replies.mfa_generate_recovery_codes = CODES;
    fireEvent.click(screen.getByRole("button", { name: "Nouveaux codes de secours" }));
    await screen.findByText(/Confirmez que c’est bien vous/);
    expect(rpc).not.toHaveBeenCalledWith("identity/mfa", "mfa_generate_recovery_codes", undefined);
    type("Code à 6 chiffres", "123456");
    fireEvent.click(screen.getByRole("button", { name: "Continuer" }));
    expect(await screen.findByTestId("mfa-recovery-codes")).toBeInTheDocument();
    unmount();
    rpc.mockClear();
    replies.mfa_status = status({ enabled: false });
    const { container } = wrap(<MfaSection />);
    await waitFor(() => expect(rpc).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it("société : la règle se choisit, « personne » se confirme, et on ne se réinitialise pas soi-même", async () => {
    replies.security_settings = { enabled: true, mfa_policy: "privileged", members: [
      { user_id: "u1", full_name: "Moi", enrolled: true, required: true }, { user_id: "u2", full_name: "Awa", enrolled: true, required: false }, { user_id: "u3", full_name: null, enrolled: false, required: true }] };
    replies.set_mfa_policy = null;
    replies.mfa_admin_reset = null;
    wrap(<SecuritySettingsPanel />);
    expect(await screen.findByRole("radio", { name: "Comptes sensibles (recommandé)" })).toBeChecked();
    expect(screen.getByText("À activer")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /Réinitialiser/ })).toHaveLength(1);
    confirm.mockResolvedValueOnce(false);
    fireEvent.click(screen.getByRole("radio", { name: "Personne" }));
    await waitFor(() => expect(confirm).toHaveBeenCalledOnce());
    expect(rpc).not.toHaveBeenCalledWith("identity/security", "set_mfa_policy", expect.anything());
    fireEvent.click(screen.getByRole("radio", { name: "Tous les membres" }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("identity/security", "set_mfa_policy", { _policy: "everyone" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Réinitialiser la double authentification de Awa" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Réinitialiser la double authentification de Awa" }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("identity/security", "mfa_admin_reset", { _user_id: "u2" }));
  });
});
