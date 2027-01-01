import { beforeAll, beforeEach, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { i18n } from "@/i18n";
import { ImportNumbering } from "@/components/ImportProcess";
import { LineAccountEditor } from "@/components/LineAccountEditor";
import { CustomsTariffsPanel } from "@/components/PurchasingReferenceSettings";
import { PortalSettingsCard } from "@/components/SupplierPortalAccess";
import { PurchaseEmailSettingsCard } from "@/components/PurchaseOrderEmail";

const mocks = vi.hoisted(() => ({ confirm: vi.fn(), post: vi.fn(), portal: {} as Record<string, unknown>, email: {} as Record<string, unknown> }));
vi.mock("@/lib/app-dialogs", () => ({ appConfirm: mocks.confirm }));
vi.mock("@/hooks/use-my-access", () => ({ useMyAccess: () => ({ data: { permissions: ["procurement.settings", "procurement.import"] } }) }));
vi.mock("@/hooks/use-gl-data", () => ({ useGLAccounts: () => ({ data: [
  { id: "a-old", code: "605000", name: "Ancien code", account_type: "expense", is_active: true, default_tax_code_id: "old" },
  { id: "a-new", code: "606000", name: "Code actif", account_type: "expense", is_active: true, default_tax_code_id: "new" },
] }) }));
vi.mock("@/hooks/use-tax-codes", () => ({ useTaxCodes: () => ({ data: [
  { id: "old", code: "TVA17", name: "", rate: 17, active: false }, { id: "new", code: "TVA18", name: "", rate: 18, active: true },
] }) }));
vi.mock("@/hooks/use-supplier-portal", async (original) => ({ ...(await original<object>()), usePortalSettings: () => mocks.portal }));
vi.mock("@/hooks/use-purchase-email", async (original) => ({ ...(await original<object>()), usePurchaseEmailSettings: () => mocks.email }));
vi.mock("@/api/client", async (original) => ({ ...(await original<object>()), isApiEnabled: () => true, apiGet: () => Promise.resolve([]), apiPost: mocks.post }));

const show = (ui: React.ReactElement) => {
  const client = new QueryClient();
  const wrap = (node: React.ReactElement) => <QueryClientProvider client={client}>{node}</QueryClientProvider>;
  const view = render(wrap(ui));
  return { ...view, again: (node: React.ReactElement) => view.rerender(wrap(node)) };
};

beforeAll(async () => { await i18n.changeLanguage("fr"); await i18n.loadNamespaces(["procurement", "common", "maintenance", "documents"]); });
beforeEach(() => { mocks.confirm.mockReset(); mocks.post.mockReset(); mocks.post.mockResolvedValue({}); });

const numbering = { last_sequence: 12, mode_codes: { sea: "BOL", air: "AIR" } };

it("enregistrer les codes de transport ne renvoie jamais le compteur, et un code vidé disparaît", async () => {
  const save = vi.fn();
  show(<ImportNumbering settings={numbering} canSettings pending={false} onSave={save} />);
  const box = screen.getByTestId("import-numbering");
  fireEvent.change(box.querySelector("#imp-code-sea")!, { target: { value: "" } });
  fireEvent.click(within(box).getByRole("button"));
  await waitFor(() => expect(save).toHaveBeenCalledWith({ mode_codes: { air: "AIR" } }));
});

it("reculer le compteur demande confirmation ; l'avancer non", async () => {
  const save = vi.fn();
  mocks.confirm.mockResolvedValueOnce(false);
  show(<ImportNumbering settings={numbering} canSettings pending={false} onSave={save} />);
  const box = screen.getByTestId("import-numbering");
  const last = box.querySelector("#imp-last-sequence")!;
  fireEvent.change(last, { target: { value: "5" } });
  fireEvent.click(within(box).getByRole("button"));
  await waitFor(() => expect(mocks.confirm).toHaveBeenCalledTimes(1));
  expect(save).not.toHaveBeenCalled();
  fireEvent.change(last, { target: { value: "40" } });
  fireEvent.click(within(box).getByRole("button"));
  await waitFor(() => expect(save).toHaveBeenCalledWith(expect.objectContaining({ last_sequence: 40 })));
  expect(mocks.confirm).toHaveBeenCalledTimes(1);
});

it("le code TVA habituel d'un compte n'est proposé que s'il est actif", () => {
  const change = vi.fn();
  show(<LineAccountEditor idPrefix="t" lines={[{ description: "Eau", accountId: null, taxCodeId: "" }]} onChange={change} />);
  fireEvent.click(screen.getByRole("checkbox"));
  const select = screen.getByRole("combobox");
  fireEvent.change(select, { target: { value: "a-old" } });
  expect(change).toHaveBeenLastCalledWith([{ description: "Eau", accountId: "a-old", taxCodeId: "" }]);
  fireEvent.change(select, { target: { value: "a-new" } });
  expect(change).toHaveBeenLastCalledWith([{ description: "Eau", accountId: "a-new", taxCodeId: "new" }]);
});

it("la catégorie douanière est exigée pour DD et absente des autres codes", async () => {
  show(<CustomsTariffsPanel />);
  fireEvent.click(await screen.findByRole("button", { name: "Ajouter un taux" }));
  const dialog = within(await screen.findByRole("dialog"));
  const save = dialog.getByRole("button", { name: "Enregistrer" });
  fireEvent.change(dialog.getByLabelText("Pays"), { target: { value: "BF" } });
  fireEvent.change(dialog.getByLabelText("Libellé"), { target: { value: "Droit de douane" } });
  fireEvent.change(dialog.getByLabelText("Taux (%)"), { target: { value: "20" } });
  fireEvent.change(dialog.getByLabelText("Code"), { target: { value: "dd" } });
  expect(save).toBeDisabled();
  fireEvent.change(dialog.getByLabelText("Catégorie (%)"), { target: { value: "20" } });
  expect(save).toBeEnabled();
  fireEvent.change(dialog.getByLabelText("Code"), { target: { value: "RS" } });
  expect(dialog.queryByLabelText("Catégorie (%)")).toBeNull();
  await act(async () => { fireEvent.click(save); });
  await waitFor(() => expect(mocks.post).toHaveBeenCalledWith(expect.stringContaining("customs-tariffs"), expect.objectContaining({ code: "RS", tec_category: null })));
});

it("une relecture des réglages garde le texte en cours de saisie (portail et courriel)", () => {
  const portal = (at: number) => ({ isError: false, dataUpdatedAt: at, data: { enabled: false, portal_url: "https://a.test", link_days: 90, session_minutes: 60, mail_configured: true, invite_subject_fr: "Ancien" } });
  const email = (at: number) => ({ isError: false, dataUpdatedAt: at, data: { enabled: false, configured: true, reply_to: "ancien@a.test", copy_to: null, default_language: "fr", company_email: null } });
  mocks.portal = portal(1); mocks.email = email(1);
  const ui = () => <><PortalSettingsCard /><PurchaseEmailSettingsCard /></>;
  const { container, again } = show(ui());
  const url = () => container.querySelector<HTMLInputElement>("#portal-url")!;
  const reply = () => container.querySelector<HTMLInputElement>("#purchase-email-reply")!;
  fireEvent.input(url(), { target: { value: "https://nouveau.test" } });
  fireEvent.input(reply(), { target: { value: "nouveau@a.test" } });
  mocks.portal = portal(2); mocks.email = email(2);
  again(ui());
  expect(url().value).toBe("https://nouveau.test");
  expect(reply().value).toBe("nouveau@a.test");
});
