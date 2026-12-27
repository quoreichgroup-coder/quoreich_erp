import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const mocks = vi.hoisted(() => ({ permissions: [] as string[] }));
const idle = { mutate: vi.fn(), isPending: false };
vi.mock("@/hooks/use-my-access", () => ({ useMyAccess: () => ({ data: { roles: ["accountant"], permissions: mocks.permissions } }) }));
vi.mock("@/hooks/use-gl-entry-batches", () => ({ useMoveGlEntries: () => idle, useGlEntryBatches: () => ({ data: [] }), useCreateGlEntryBatch: () => idle, useDeleteGlEntryBatch: () => idle }));
vi.mock("@/hooks/use-post-manual-entries", () => ({ usePostManualEntries: () => idle }));
vi.mock("@/hooks/use-gl-books", () => ({ useGlDocumentSettings: () => ({ data: undefined }) }));
vi.mock("@/hooks/use-tenant-currency", () => ({ useTenantCurrency: () => "XOF" }));
vi.mock("@/hooks/use-journal-data", () => ({ useDeleteJournalEntry: () => idle }));
vi.mock("@/components/DocumentDetail", () => ({ DocumentPrintButtons: () => null }));
vi.mock("@/components/GlTransferSelection", () => ({ GlTransferSelection: () => null }));
vi.mock("@/components/BulkSelection", async (original) => ({ ...(await original<object>()), useBulkRun: () => idle }));

import { GlEntryBulkBar } from "../GlEntryBulkBar";
import { DraftEntryActions } from "../DraftEntryActions";

const draft = { id: "e1", entry_number: "OD-1", piece_number: "BR-1", entry_date: "2026-05-01", description: "Essai", source: "manual", status: "draft", lines: [] };
const show = (permissions: string[]) => {
  mocks.permissions = permissions;
  const sel = { chosen: [draft], clear: vi.fn(), setAll: vi.fn() } as any;
  return render(<MemoryRouter><GlEntryBulkBar sel={sel} onRefusals={vi.fn()} /><DraftEntryActions entry={draft} onLeave={vi.fn()} /></MemoryRouter>);
};
const post = () => screen.queryByRole("button", { name: /Comptabiliser/ });
afterEach(cleanup);

describe("droits de saisie et de comptabilisation (V498)", () => {
  it("les deux droits : tout est actif", () => {
    show(["accounting.entry", "accounting.post_entry"]);
    expect(post()).toBeEnabled();
    expect(screen.getByTestId("je-edit")).toBeInTheDocument();
    expect(screen.queryByTestId("gl-missing-post-right")).toBeNull();
  });
  it("saisie seule : Comptabiliser est désactivé et le droit manquant est nommé", () => {
    show(["accounting.entry"]);
    expect(post()).toBeDisabled();
    expect(screen.getByTestId("gl-missing-post-right")).toHaveTextContent("accounting.post_entry");
    expect(screen.getByTestId("je-edit")).toBeInTheDocument();
  });
  it("comptabilisation seule : ni correction ni rangement dans un lot", () => {
    show(["accounting.post_entry"]);
    expect(post()).toBeEnabled();
    expect(screen.queryByTestId("je-edit")).toBeNull();
    expect(screen.queryByRole("combobox")).toBeNull();
  });
  it("le rôle Comptable sans aucun des deux droits ne suffit plus", () => {
    show([]);
    expect(post()).toBeNull();
    expect(screen.queryByTestId("je-edit")).toBeNull();
  });
});
