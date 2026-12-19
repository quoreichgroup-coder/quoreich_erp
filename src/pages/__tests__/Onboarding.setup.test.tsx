import React from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import Onboarding from "@/pages/Onboarding";

const mocks = vi.hoisted(() => ({ post: vi.fn(), setup: undefined as Record<string, unknown> | undefined, tenant: null as string | null, setupError: false, setupVisible: true, refetch: vi.fn(), signOut: vi.fn() }));
vi.mock("@/api/client", () => ({
  isApiEnabled: () => true,
  apiGet: async () => { if (mocks.tenant) mocks.setupVisible = true; return { tenant_id: mocks.tenant }; },
  apiPost: mocks.post,
}));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "user-a" }, signOut: mocks.signOut }) }));
vi.mock("@/hooks/use-tenant", () => ({ useTenantId: () => ({ data: mocks.tenant, isLoading: false }) }));
vi.mock("@/hooks/use-company-setup", () => ({
  useCompanySetup: () => ({ data: mocks.setupVisible ? mocks.setup : undefined, isLoading: false, isError: mocks.setupError, refetch: mocks.refetch }),
  useSaveCompanySetupStep: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useCompleteCompanySetup: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useSavedCompanyLogo: () => null,
}));
vi.mock("@/hooks/use-language", () => ({ useLanguageContext: () => ({ data: undefined, isLoading: false, isError: false }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

function Fixture({ client }: { client: QueryClient }) {
  return <QueryClientProvider client={client}>
    <MemoryRouter initialEntries={["/onboarding"]}><Routes>
      <Route path="/onboarding" element={<Onboarding />} />
      <Route path="/" element={<h1>Espace de gestion</h1>} />
    </Routes></MemoryRouter>
  </QueryClientProvider>;
}
function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(<Fixture client={client} />);
  return { ...view, refresh: () => view.rerender(<Fixture client={client} />) };
}

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  mocks.post.mockReset(); mocks.setup = undefined; mocks.tenant = null; mocks.setupError = false; mocks.setupVisible = true;
  mocks.refetch.mockReset(); mocks.signOut.mockReset();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("keeps a newly created company in onboarding at the identity step", async () => {
  mocks.post.mockImplementation(async () => {
    mocks.tenant = "tenant-a";
    mocks.setup = { tenant_id: "tenant-a", is_admin: true, status: "in_progress", step: 2, version: 1,
      company: { name: "Société Test", currency: "XOF" }, regional: { language: "fr", locale: "fr-BF", timezone: "", languages: ["fr"] } };
    return {};
  });
  show();
  fireEvent.click(await screen.findByRole("button", { name: "Créer une entreprise" }));
  fireEvent.change(screen.getByLabelText(/Nom de l’entreprise/), { target: { value: "Société Test" } });
  fireEvent.click(screen.getByRole("checkbox", { name: /administrateur/ }));
  fireEvent.click(screen.getByRole("button", { name: "Créer et continuer" }));
  expect(await screen.findByRole("heading", { name: "Identité de l’entreprise" })).toBeInTheDocument();
  expect(mocks.post).toHaveBeenCalledExactlyOnceWith("/api/v1/admin/onboarding/create", { value: "Société Test" });
  expect(screen.queryByRole("heading", { name: "Espace de gestion" })).not.toBeInTheDocument();
});

it("recovers a committed company when the create response is lost", async () => {
  mocks.setupVisible = false;
  mocks.post.mockImplementation(async () => {
    mocks.tenant = "tenant-a";
    mocks.setup = { tenant_id: "tenant-a", is_admin: true, status: "in_progress", step: 2, version: 1,
      company: { name: "Société Test", currency: "XOF" }, regional: { language: "fr", locale: "fr-BF", timezone: "", languages: ["fr"] } };
    throw new Error("response lost after commit");
  });
  show();
  fireEvent.click(await screen.findByRole("button", { name: "Créer une entreprise" }));
  fireEvent.change(screen.getByLabelText(/Nom de l’entreprise/), { target: { value: "Société Test" } });
  fireEvent.click(screen.getByRole("checkbox", { name: /administrateur/ }));
  fireEvent.click(screen.getByRole("button", { name: "Créer et continuer" }));
  expect(await screen.findByRole("heading", { name: "Identité de l’entreprise" })).toBeInTheDocument();
  expect(mocks.post).toHaveBeenCalledOnce();
});

it("preserves the invitation-code join flow", async () => {
  mocks.post.mockResolvedValue({});
  show();
  fireEvent.click(await screen.findByRole("button", { name: "Rejoindre une entreprise" }));
  fireEvent.change(screen.getByLabelText(/Code d’invitation/), { target: { value: "ABCD-EFGH" } });
  fireEvent.click(screen.getByRole("button", { name: "Rejoindre" }));
  expect(await screen.findByRole("heading", { name: "Espace de gestion" })).toBeInTheDocument();
  expect(mocks.post).toHaveBeenCalledExactlyOnceWith("/api/v1/admin/onboarding/join", { value: "ABCD-EFGH" });
});

it("redirects an already completed company to its workspace", async () => {
  mocks.tenant = "tenant-a";
  mocks.setup = { tenant_id: "tenant-a", is_admin: true, status: "complete", step: 4, version: 1,
    company: { name: "Test", currency: "XOF" }, regional: { language: "fr", locale: "fr-BF", timezone: "UTC", languages: ["fr"] } };
  show();
  expect(await screen.findByRole("heading", { name: "Espace de gestion" })).toBeInTheDocument();
});

it("preserves the draft when a background setup refresh fails", async () => {
  mocks.tenant = "tenant-a";
  mocks.setup = { tenant_id: "tenant-a", is_admin: true, status: "in_progress", step: 2, version: 1,
    company: { name: "Test", currency: "XOF" }, regional: { language: "fr", locale: "fr-BF", timezone: "UTC", languages: ["fr"] } };
  const view = show();
  await screen.findByRole("heading", { name: "Identité de l’entreprise" });
  fireEvent.change(screen.getByLabelText(/Raison sociale/), { target: { value: "Brouillon conservé" } });
  mocks.setupError = true;
  view.refresh();
  expect(screen.getByLabelText(/Raison sociale/)).toHaveValue("Brouillon conservé");
});

it("lets a waiting member check completion and sign out without reloading", async () => {
  mocks.tenant = "tenant-a";
  mocks.setup = { tenant_id: "tenant-a", is_admin: false, status: "in_progress", step: 2, version: 1,
    company: { name: "Test", currency: "XOF" }, regional: { language: "fr", locale: "fr-BF", timezone: "UTC", languages: ["fr"] } };
  const view = show();
  fireEvent.click(await screen.findByRole("button", { name: "Réessayer" }));
  expect(mocks.refetch).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole("button", { name: "Se déconnecter" }));
  expect(mocks.signOut).toHaveBeenCalledOnce();
  mocks.setup = { ...mocks.setup, status: "complete", step: 4 }; view.refresh();
  expect(await screen.findByRole("heading", { name: "Espace de gestion" })).toBeInTheDocument();
});
