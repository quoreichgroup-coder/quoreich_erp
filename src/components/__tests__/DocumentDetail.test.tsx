import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { DocumentDetail, DocumentPrintButtons } from "@/components/DocumentDetail";
import type { PdfPreviewRequest } from "@/components/DocumentPdfPreview";
import { queryClient } from "@/lib/query-client";

const calls = vi.hoisted(() => ({ blob: vi.fn(), identity: vi.fn(), save: vi.fn(), xlsx: vi.fn() }));
vi.mock("@/components/Attachments", () => ({ Attachments: () => null }));
vi.mock("@/components/DocumentPdfPreview", () => ({ DocumentPdfPreview: ({ request, onClose }: { request: PdfPreviewRequest | null; onClose: () => void }) => request
  ? <div role="dialog" aria-label={request.title}><button onClick={() => request.load()}>Charger le PDF</button><button onClick={onClose}>Fermer aperçu</button></div> : null }));
vi.mock("@/lib/document-pdf", () => ({ createDocumentPDFBlob: calls.blob, printDocumentPDF: calls.save, exportDocumentXLSX: calls.xlsx }));
vi.mock("@/api/client", () => ({ isApiEnabled: () => true, apiGet: calls.identity }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
vi.mock("@/hooks/use-tenant", () => ({ fetchTenantId: vi.fn(async () => "company-a") }));

beforeEach(() => {
  vi.clearAllMocks();
  queryClient.clear();
  calls.identity.mockResolvedValue({ name: "Société visible" });
  calls.blob.mockResolvedValue(new Blob(["%PDF-1.7"], { type: "application/pdf" }));
});

it("opens a preview of the visible document and keeps that snapshot when props change", async () => {
  const props = { title: "Facture FAC-1", fileName: "facture-1", header: [["Client", "Client A"]] as [string, string][], columns: [{ label: "Libellé" }], rows: [["Ligne A"]], footer: [["Total TTC", "118 EUR", true]] as [string, string, boolean][] };
  const view = render(<DocumentDetail {...props} />);
  fireEvent.click(screen.getByRole("button", { name: "Aperçu et impression" }));
  expect(calls.save).not.toHaveBeenCalled();
  view.rerender(<DocumentDetail {...props} rows={[["Ligne B"]]} />);
  fireEvent.click(screen.getByRole("button", { name: "Charger le PDF" }));
  await waitFor(() => expect(calls.blob).toHaveBeenCalledWith(expect.objectContaining({ title: "Facture FAC-1", rows: [["Ligne A"]], company: { name: "Société visible" } })));
});

it("groups secondary exports behind a named menu", async () => {
  render(<DocumentDetail title="Commande" fileName="commande" header={[]} columns={[{ label: "Article" }]} rows={[["A"]]} footer={[]} />);
  expect(screen.queryByRole("menuitem", { name: "Excel" })).not.toBeInTheDocument();
  fireEvent.keyDown(screen.getByRole("button", { name: "Exporter" }), { key: "ArrowDown" });
  fireEvent.click(await screen.findByRole("menuitem", { name: "Excel" }));
  await waitFor(() => expect(calls.xlsx).toHaveBeenCalledWith(expect.objectContaining({ rows: [["A"]] })));
});

it("builds a standalone document once when the preview is requested", async () => {
  const build = vi.fn(() => ({ title: "Réception", fileName: "reception", header: [], columns: [{ label: "Article" }], rows: [["Reçu"]], footer: [] }));
  render(<DocumentPrintButtons build={build} />);
  fireEvent.click(screen.getByRole("button", { name: "Aperçu et impression" }));
  fireEvent.click(screen.getByRole("button", { name: "Charger le PDF" }));
  await waitFor(() => expect(calls.blob).toHaveBeenCalled());
  expect(build).toHaveBeenCalledTimes(1);
  expect(calls.save).not.toHaveBeenCalled();
});

it("reuses the cached company identity across successive prints", async () => {
  render(<DocumentDetail title="Facture" fileName="facture" header={[]} columns={[{ label: "Libellé" }]} rows={[["A"]]} footer={[]} />);
  for (let i = 0; i < 2; i += 1) {
    fireEvent.click(screen.getByRole("button", { name: "Aperçu et impression" }));
    fireEvent.click(screen.getByRole("button", { name: "Charger le PDF" }));
    await waitFor(() => expect(calls.blob).toHaveBeenCalledTimes(i + 1));
    fireEvent.click(screen.getByRole("button", { name: "Fermer aperçu" }));
  }
  expect(calls.identity).toHaveBeenCalledOnce();
  expect(calls.blob).toHaveBeenLastCalledWith(expect.objectContaining({ company: { name: "Société visible" } }));
});
