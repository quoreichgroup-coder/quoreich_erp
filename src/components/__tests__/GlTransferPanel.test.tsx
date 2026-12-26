import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GlTransferAction, GlTransferModulePanel, GlTransferPanel } from "@/components/GlTransferPanel";

const mocks = vi.hoisted(() => ({
  permission: true, tenant: "alpha", timing: "on_request", simulate: vi.fn(), transfer: vi.fn(), save: vi.fn(), refetch: vi.fn(),
}));
vi.mock("@/hooks/use-tenant", () => ({ useTenantId: () => ({ data: mocks.tenant }) }));
vi.mock("@/hooks/use-my-access", () => ({ useMyAccess: () => ({ data: { permissions: mocks.permission ? ["accounting.transfer"] : [] } }) }));
vi.mock("@/hooks/use-tenant-currency", () => ({ useTenantCurrency: () => "EUR" }));
vi.mock("@/hooks/use-gl-transfer", () => ({ useGlTransferWorkflow: () => ({
  settings: { data: { module_code: "AP", timing: mocks.timing, batch_mode: "append", consolidation: "none" }, refetch: mocks.refetch },
  simulate: { mutateAsync: mocks.simulate, isPending: false },
  transfer: { mutateAsync: mocks.transfer, isPending: false },
  save: { mutateAsync: mocks.save, isPending: false },
}) }));
const preview = { module_code: "AP", to: "2026-11-29", token: "snapshot-1", entry_count: 1,
  rows: [{ journal_code: "AC", period: "2026-11", group_key: "one", account_code: "601", account_name: "Achats", debit: 10.25, credit: 0, entry_count: 1 }] };

describe("Passage au grand livre", () => {
  beforeEach(() => { vi.clearAllMocks(); mocks.permission = true; mocks.timing = "on_request"; mocks.tenant = "alpha"; mocks.simulate.mockResolvedValue(preview); mocks.transfer.mockResolvedValue({ posted: 1, grouped: 0, batches: [] }); });
  it("demande une simulation avant confirmation et conserve les centimes", async () => {
    render(<GlTransferPanel module="AP" />);
    expect(screen.queryByRole("button", { name: "Confirmer le transfert" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Simuler le transfert" }));
    await screen.findByRole("dialog");
    expect(screen.getAllByText(/10,25/).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "Confirmer le transfert" }));
    await waitFor(() => expect(mocks.transfer).toHaveBeenCalledWith({ to: preview.to, token: "snapshot-1" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });
  it("garde la simulation ouverte et affiche le refus du serveur", async () => {
    mocks.transfer.mockRejectedValue({ message: "Les écritures ont changé", code: "QG040" });
    render(<GlTransferPanel module="AP" />);
    fireEvent.click(screen.getByRole("button", { name: "Simuler le transfert" }));
    await screen.findByRole("dialog");
    fireEvent.click(screen.getByRole("button", { name: "Confirmer le transfert" }));
    await screen.findByText("Les écritures ont changé");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
  it("verrouille le parcours sans droit de transfert", () => {
    mocks.permission = false;
    render(<GlTransferPanel module="AP" />);
    expect(screen.queryByRole("button", { name: "Simuler le transfert" })).not.toBeInTheDocument();
  });
  it("ferme une simulation lors du changement de société", async () => {
    const view = render(<GlTransferPanel module="AP" />);
    fireEvent.click(screen.getByRole("button", { name: "Simuler le transfert" }));
    await screen.findByRole("dialog");
    mocks.tenant = "beta"; view.rerender(<GlTransferPanel module="AP" />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
  it("propose le transfert sans les réglages dans l'onglet Comptabilisation", async () => {
    render(<GlTransferAction module="AR" />);
    expect(screen.queryByRole("button", { name: "Enregistrer les réglages" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Simuler le transfert" }));
    await screen.findByRole("dialog");
  });
  it("ne montre rien quand les écritures passent à la validation, ni sans le droit", () => {
    mocks.timing = "on_post";
    const view = render(<GlTransferAction module="AR" />);
    expect(view.container).toBeEmptyDOMElement();
    mocks.timing = "on_request"; mocks.permission = false; view.rerender(<GlTransferAction module="AR" />);
    expect(view.container).toBeEmptyDOMElement();
  });
  it("nomme chaque module en clair dans la liste", () => {
    render(<GlTransferModulePanel />);
    fireEvent.click(screen.getByRole("combobox", { name: "Module" }));
    const names = screen.getAllByRole("option").map((o) => o.textContent);
    expect(names).toEqual(expect.arrayContaining(["Approvisionnement", "Gestion des stocks", "Trésorerie", "Notes de frais", "Immobilisations"]));
    expect(names.filter((n) => n?.includes("catalog."))).toEqual([]);
  });
});
