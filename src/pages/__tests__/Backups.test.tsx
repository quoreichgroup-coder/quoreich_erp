import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BackupOverview, BackupRequest } from "@/lib/backups";

const etat = vi.hoisted(() => ({ data: undefined as unknown, permissions: ["backups.run", "backups.load"], load: vi.fn(), decide: vi.fn() }));
vi.mock("@/components/PageShell", () => ({ PageShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock("@/components/PageHeader", () => ({ PageHeader: ({ title, actions }: { title: string; actions: React.ReactNode }) => <div><h1>{title}</h1>{actions}</div> }));
vi.mock("@/hooks/use-my-access", async (original) => ({ ...(await original<object>()), useMyAccess: () => ({ data: { roles: [], permissions: etat.permissions } }) }));
vi.mock("@/hooks/use-backups", () => ({
  useBackups: () => ({ data: etat.data, error: null, isPending: false, refetch: vi.fn() }),
  useRequestDump: () => ({ mutate: vi.fn(), isPending: false }),
  useRequestLoad: () => ({ mutate: etat.load, isPending: false }),
  useDecideLoad: () => ({ mutate: etat.decide, isPending: false }),
  useCancelBackup: () => ({ mutate: vi.fn(), isPending: false }),
}));
import Backups from "@/pages/Backups";

const demande: BackupRequest = { id: "r1", kind: "load", archive_id: "a1", status: "pending_approval", reason: "Retour", mine: false,
  requested_by_name: "Awa", requested_at: "2026-12-21T08:00:00Z", decided_by_name: null, decided_at: null, decision_comment: null, finished_at: null, message: null };
const vue = (v: Partial<BackupOverview> = {}): BackupOverview => ({ service_available: true, last_full_backup: null, full_backup_failing: false, requests: [],
  archives: [{ id: "a1", file_name: "a.tar.gz", sha256: "x", schema_version: "V413", row_count: 10, file_count: 1, missing_files: 0, size_bytes: 2048, created_at: "2026-12-20T08:00:00Z" }], ...v });

describe("Sauvegardes", () => {
  beforeEach(() => { etat.data = vue(); etat.permissions = ["backups.run", "backups.load"]; etat.load.mockReset(); etat.decide.mockReset(); });

  it("exige le nom de la société et un motif avant de demander un rechargement", () => {
    render(<Backups />);
    fireEvent.click(screen.getByRole("button", { name: "Recharger" }));
    const envoyer = screen.getByRole("button", { name: "Demander le rechargement" });
    fireEvent.change(screen.getByLabelText("Motif *"), { target: { value: "Retour" } });
    expect(envoyer).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Nom exact de la société *"), { target: { value: "ACME" } });
    fireEvent.click(envoyer);
    expect(etat.load.mock.calls[0][0]).toEqual({ archiveId: "a1", companyName: "ACME", reason: "Retour" });
  });

  it("bloque les demandes quand le service est absent", () => {
    etat.data = vue({ service_available: false });
    render(<Backups />);
    expect(screen.getByText("Service de sauvegarde absent")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sauvegarder la société" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Recharger" })).toBeDisabled();
  });

  it("le demandeur annule, une autre personne décide, un refus demande un motif", () => {
    etat.data = vue({ requests: [{ ...demande, mine: true }] });
    const { unmount } = render(<Backups />);
    expect(screen.queryByRole("button", { name: "Approuver" })).toBeNull();
    expect(screen.getByRole("button", { name: "Annuler la demande" })).toBeEnabled();
    unmount();
    etat.data = vue({ requests: [demande] });
    render(<Backups />);
    expect(screen.queryByRole("button", { name: "Annuler la demande" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Refuser" }));
    expect(within(screen.getByRole("dialog")).getByRole("button", { name: "Refuser le rechargement" })).toBeDisabled();
  });

  it("sans droit, aucune action", () => {
    etat.permissions = [];
    etat.data = vue({ requests: [demande] });
    render(<Backups />);
    for (const nom of ["Sauvegarder la société", "Recharger", "Approuver", "Refuser"]) expect(screen.queryByRole("button", { name: nom })).toBeNull();
  });
});
