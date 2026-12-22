import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { CompanySetupWizard } from "@/components/CompanySetupWizard";
import type { CompanySetup } from "@/hooks/use-company-setup";

const mocks = vi.hoisted(() => ({ save: vi.fn(), complete: vi.fn(), pending: false, allowedLanguages: ["fr", "en"], savedLogo: null as string | null }));
vi.mock("@/hooks/use-company-setup", () => ({
  useSaveCompanySetupStep: () => ({ mutateAsync: mocks.save, isPending: mocks.pending }),
  useCompleteCompanySetup: () => ({ mutateAsync: mocks.complete, isPending: false }),
  useSavedCompanyLogo: () => mocks.savedLogo,
}));
vi.mock("@/hooks/use-language", () => ({ useLanguageContext: () => ({
  isLoading: false, isError: false,
  data: { allowed_languages: mocks.allowedLanguages, languages: [{ code: "fr", label: "Français" }, { code: "en", label: "English" }],
    locales: [{ code: "fr-BF", language: "fr", label: "Français (Burkina Faso)" }, { code: "en-GB", language: "en", label: "English (United Kingdom)" }] },
}) }));

const state = (step: CompanySetup["step"] = 2): CompanySetup => ({
  tenant_id: "company-a", is_admin: true, status: "in_progress", step, version: 1,
  company: { name: "QERP Test", legal_name: "", address: "", phone: "", email: "", rccm: "", tax_id: "", bank_details: "", currency: "XOF" },
  regional: { language: "fr", locale: "fr-BF", timezone: "Africa/Ouagadougou", languages: ["fr", "en"] },
});

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  mocks.pending = false;
  mocks.allowedLanguages = ["fr", "en"];
  mocks.savedLogo = null;
  mocks.save.mockReset().mockResolvedValue(state(3));
  mocks.complete.mockReset().mockResolvedValue({ ...state(4), status: "complete" });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("CompanySetupWizard", () => {
  it("resumes the saved step and focuses its heading", async () => {
    render(<CompanySetupWizard setup={state(3)} />);
    expect(screen.getByLabelText(/Devise de base/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/Raison sociale/)).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("heading", { name: "Préférences régionales" })).toHaveFocus());
  });

  it("requires legal identity and address before saving step two", async () => {
    render(<CompanySetupWizard setup={state()} />);
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer et continuer" }));
    expect(await screen.findByText("La raison sociale est obligatoire.")).toBeInTheDocument();
    expect(screen.getByText("L’adresse est obligatoire.")).toBeInTheDocument();
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it("saves only the entered identity and allows optional details to remain empty", async () => {
    render(<CompanySetupWizard setup={state()} />);
    fireEvent.change(screen.getByLabelText(/Raison sociale/), { target: { value: " Société Test " } });
    fireEvent.change(screen.getByLabelText(/^Adresse/), { target: { value: " Ouagadougou " } });
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer et continuer" }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledExactlyOnceWith({ step: 2, values: {
      legal_name: "Société Test", address: "Ouagadougou", phone: "", email: "", rccm: "", tax_id: "", bank_details: "",
    } }));
    expect(await screen.findByRole("heading", { name: "Préférences régionales" })).toBeInTheDocument();
  });

  it("uploads the company logo from the profile step and saves it with the identity", async () => {
    render(<CompanySetupWizard setup={state()} />);
    fireEvent.change(screen.getByLabelText(/Raison sociale/), { target: { value: "Société Test" } });
    fireEvent.change(screen.getByLabelText(/^Adresse/), { target: { value: "Ouagadougou" } });
    const png = new File([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], "logo.png", { type: "image/png" });
    fireEvent.change(screen.getByLabelText(/^Logo \(PNG ou JPEG/), { target: { files: [png] } });
    expect(await screen.findByRole("img", { name: "Logo de la société" })).toHaveAttribute("src", expect.stringMatching(/^data:image\/png;base64,/));
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer et continuer" }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
    expect(mocks.save.mock.calls[0][0].values.logo).toMatch(/^data:image\/png;base64,/);
  });

  it("shows the saved logo on step two and keeps it unless the administrator changes it", async () => {
    mocks.savedLogo = "data:image/png;base64,iVBORw0KGgo=";
    render(<CompanySetupWizard setup={state()} />);
    expect(await screen.findByRole("img", { name: "Logo de la société" })).toHaveAttribute("src", mocks.savedLogo);
    fireEvent.change(screen.getByLabelText(/Raison sociale/), { target: { value: "Société Test" } });
    fireEvent.change(screen.getByLabelText(/^Adresse/), { target: { value: "Ouagadougou" } });
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer et continuer" }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
    expect(mocks.save.mock.calls[0][0].values).not.toHaveProperty("logo");
  });

  it("refuses a logo that is not a PNG or JPEG image", async () => {
    render(<CompanySetupWizard setup={state()} />);
    const svg = new File(["<svg/>"], "logo.svg", { type: "image/svg+xml" });
    fireEvent.change(screen.getByLabelText(/^Logo \(PNG ou JPEG/), { target: { files: [svg] } });
    await waitFor(() => expect(screen.getByText("Aucun logo")).toBeInTheDocument());
    expect(screen.queryByRole("img", { name: "Logo de la société" })).not.toBeInTheDocument();
  });

  it("keeps unsaved fields when a background refresh changes saved values", () => {
    const initial = state();
    const view = render(<CompanySetupWizard setup={initial} />);
    fireEvent.change(screen.getByLabelText(/Raison sociale/), { target: { value: "Saisie en cours" } });
    view.rerender(<CompanySetupWizard setup={{ ...initial, company: { ...initial.company, legal_name: "Ancienne valeur" } }} />);
    expect(screen.getByLabelText(/Raison sociale/)).toHaveValue("Saisie en cours");
  });

  it("rejects invalid timezones before persisting regional settings", async () => {
    render(<CompanySetupWizard setup={state(3)} />);
    fireEvent.change(screen.getByLabelText(/Fuseau horaire/), { target: { value: "unknown/place" } });
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer et continuer" }));
    expect(await screen.findByText("Choisissez un fuseau horaire IANA valide.")).toBeInTheDocument();
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it("saves regional settings without activating accounting, tax, payroll or stock", async () => {
    mocks.save.mockResolvedValue(state(4));
    render(<CompanySetupWizard setup={state(3)} />);
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer et continuer" }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledExactlyOnceWith({ step: 3, values: {
      currency: "XOF", language: "fr", locale: "fr-BF", timezone: "Africa/Ouagadougou", languages: ["fr", "en"],
    } }));
    expect(await screen.findByRole("heading", { name: "Vérifier et terminer" })).toBeInTheDocument();
    expect(mocks.complete).not.toHaveBeenCalled();
    expect(screen.getByText(/comptabilité.*fiscalité.*paie.*stock/i)).toBeInTheDocument();
  });

  it("interprets an empty company language list as all active languages", async () => {
    const initial = state(3);
    initial.regional.languages = [];
    render(<CompanySetupWizard setup={initial} />);
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer et continuer" }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledWith({ step: 3, values: {
      currency: "XOF", language: "fr", locale: "fr-BF", timezone: "Africa/Ouagadougou", languages: ["fr", "en"],
    } }));
  });

  it("lets company administrators add an active language beyond the current company list", async () => {
    mocks.allowedLanguages = ["fr"];
    const initial = state(3);
    initial.regional.languages = ["fr"];
    render(<CompanySetupWizard setup={initial} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "English" }));
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer et continuer" }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledWith({ step: 3, values: {
      currency: "XOF", language: "fr", locale: "fr-BF", timezone: "Africa/Ouagadougou", languages: ["fr", "en"],
    } }));
  });

  it("keeps a cleared language draft when an unrestricted company refreshes", () => {
    const initial = state(3);
    initial.regional.languages = [];
    const view = render(<CompanySetupWizard setup={initial} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Français" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "English" }));
    view.rerender(<CompanySetupWizard setup={{ ...initial }} />);
    expect(screen.getByRole("checkbox", { name: "Français" })).not.toBeChecked();
    expect(screen.getByRole("checkbox", { name: "English" })).not.toBeChecked();
  });

  it("uses saved server language normalization when editing the summary", async () => {
    const initial = state(3);
    initial.regional.language = "en";
    initial.regional.languages = ["en"];
    const saved = state(4);
    saved.regional.language = "en";
    mocks.save.mockResolvedValue(saved);
    render(<CompanySetupWizard setup={initial} />);
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer et continuer" }));
    fireEvent.click(await screen.findByRole("button", { name: "Modifier les préférences" }));
    expect(screen.getByRole("checkbox", { name: "Français" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "English" })).toBeChecked();
  });

  it("offers editing from the summary and completes only after the explicit action", async () => {
    const onComplete = vi.fn();
    render(<CompanySetupWizard setup={state(4)} onComplete={onComplete} />);
    expect(mocks.complete).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Modifier l’identité" }));
    expect(screen.getByLabelText(/Raison sociale/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retour au récapitulatif" }));
    fireEvent.click(screen.getByRole("button", { name: "Terminer la configuration" }));
    await waitFor(() => expect(onComplete).toHaveBeenCalledOnce());
    expect(mocks.complete).toHaveBeenCalledExactlyOnceWith();
  });

  it("shows non-administrators a waiting state with no editable fields", () => {
    render(<CompanySetupWizard setup={{ ...state(), is_admin: false }} />);
    expect(screen.getByText(/administrateur.*termine/i)).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Enregistrer et continuer" })).not.toBeInTheDocument();
  });

  it("requires a company name and administrator confirmation for creation", async () => {
    const create = vi.fn().mockResolvedValue(undefined);
    render(<CompanySetupWizard onCreate={create} />);
    fireEvent.change(screen.getByLabelText(/Nom de l’entreprise/), { target: { value: "Ma société" } });
    fireEvent.click(screen.getByRole("button", { name: "Créer et continuer" }));
    expect(await screen.findByText("Confirmez votre rôle d’administrateur pour continuer.")).toBeInTheDocument();
    expect(create).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("checkbox", { name: /administrateur/ }));
    fireEvent.click(screen.getByRole("button", { name: "Créer et continuer" }));
    await waitFor(() => expect(create).toHaveBeenCalledExactlyOnceWith("Ma société"));
    expect(mocks.complete).not.toHaveBeenCalled();
  });

  it("prevents duplicate writes while saving and exposes recoverable write failures", async () => {
    mocks.save.mockRejectedValue(new Error("offline"));
    const initial = state();
    initial.company.legal_name = "Société Test";
    initial.company.address = "Ouagadougou";
    render(<CompanySetupWizard setup={initial} />);
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer et continuer" }));
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer et continuer" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/enregistrement.*réessayez/i);
    expect(mocks.save).toHaveBeenCalledOnce();
    expect(screen.getByLabelText(/Raison sociale/)).toHaveValue("Société Test");
    expect(screen.getByRole("button", { name: "Enregistrer et continuer" })).toBeEnabled();
  });
});
