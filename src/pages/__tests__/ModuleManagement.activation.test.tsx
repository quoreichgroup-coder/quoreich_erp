import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const state = vi.hoisted(() => ({ activate: vi.fn(), deactivate: vi.fn(), preview: vi.fn(), rows: [] as unknown[], workflow: vi.fn(), alerts: vi.fn() }));
vi.mock("@/hooks/use-license-data", () => ({
  useTenantModules: () => ({ data: state.rows, isPending: false, isError: false, refetch: vi.fn() }),
  useLicenses: () => ({ data: [] }),
  useActivateModule: () => ({ mutateAsync: state.activate, mutate: state.activate, isPending: false }),
  useDeactivateModule: () => ({ mutateAsync: state.deactivate, mutate: state.deactivate, isPending: false }),
  usePreviewModuleActivation: () => ({ mutateAsync: state.preview, isPending: false, reset: vi.fn() }),
  toModuleState: (row: unknown) => row,
  toLicense: (row: unknown) => row,
}));
vi.mock("@/hooks/use-tenant", () => ({ useTenantId: () => ({ data: "tenant-a" }) }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "admin-a" } }) }));
vi.mock("@/hooks/use-workflow-data", () => ({ useWorkflowRules: state.workflow, simulateWorkflowRules: vi.fn() }));
vi.mock("@/hooks/use-alerts-data", () => ({ useERPAlerts: state.alerts }));
vi.mock("@/api/client", () => ({ isApiEnabled: () => true, apiGet: async () => ({ name: "Société A", currency: "XOF" }) }));
vi.mock("@/components/PageShell", () => ({ PageShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

import ModuleManagement from "../ModuleManagement";

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><MemoryRouter><ModuleManagement /></MemoryRouter></QueryClientProvider>);
}

beforeEach(() => {
  state.rows = [];
  state.activate.mockReset().mockResolvedValue({});
  state.deactivate.mockReset().mockResolvedValue({});
  state.preview.mockReset().mockResolvedValue({ requested: "Procurement", modules: ["GL", "AP", "Procurement"], already_active: [] });
  state.workflow.mockReset().mockReturnValue({ data: [] });
  state.alerts.mockReset().mockReturnValue({ data: [] });
});
afterEach(cleanup);

describe("module catalogue activation", () => {
  it("opens the dependency preview and requires explicit group confirmation", async () => {
    const user = userEvent.setup();
    renderPage();
    const trigger = screen.getByRole("button", { name: "Activer Approvisionnement" });
    await user.click(trigger);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Grand livre")).toBeInTheDocument();
    expect(within(dialog).getByText("Comptes fournisseurs")).toBeInTheDocument();
    expect(state.activate).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Confirmer l’activation" }));
    expect(state.activate).toHaveBeenCalledWith({ moduleName: "Procurement", modules: ["GL", "AP", "Procurement"] });
  });

  it("keeps a failed group inactive and exposes a retryable error in the dialog", async () => {
    state.activate.mockRejectedValue(new Error("Activation refusée"));
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole("button", { name: "Activer Approvisionnement" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Confirmer l’activation" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Activation refusée");
    await user.click(within(dialog).getByRole("button", { name: "Annuler" }));
    const trigger = screen.getByRole("button", { name: "Activer Approvisionnement" });
    expect(trigger).toBeEnabled();
    await waitFor(() => expect(trigger).toHaveFocus());
    expect(state.activate).toHaveBeenCalledTimes(1);
  });

  it("views the catalogue without querying inactive business workflows or alerts", () => {
    renderPage();
    expect(screen.getByRole("heading", { name: "Gestion des modules" })).toBeInTheDocument();
    expect(state.workflow).not.toHaveBeenCalled();
    expect(state.alerts).not.toHaveBeenCalled();
  });
});
