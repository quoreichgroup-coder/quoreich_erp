import { useRef, useState } from "react";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DocumentPdfPreview, type PdfPreviewRequest } from "../DocumentPdfPreview";

const createObjectURL = vi.fn<(blob: Blob) => string>();
const revokeObjectURL = vi.fn<(url: string) => void>();
const originalCreate = Object.getOwnPropertyDescriptor(URL, "createObjectURL");
const originalRevoke = Object.getOwnPropertyDescriptor(URL, "revokeObjectURL");

beforeEach(() => {
  let nextUrl = 0;
  createObjectURL.mockReset().mockImplementation(() => `blob:pdf-preview-${++nextUrl}`);
  revokeObjectURL.mockReset();
  Object.defineProperty(URL, "createObjectURL", { configurable: true, value: createObjectURL });
  Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: revokeObjectURL });
});

afterEach(() => {
  cleanup();
  if (originalCreate) Object.defineProperty(URL, "createObjectURL", originalCreate);
  else Reflect.deleteProperty(URL, "createObjectURL");
  if (originalRevoke) Object.defineProperty(URL, "revokeObjectURL", originalRevoke);
  else Reflect.deleteProperty(URL, "revokeObjectURL");
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

const pdf = (reference = "FAC-1") => new Blob([`%PDF-1.7\n${reference}\n%%EOF`], { type: "application/pdf" });
const requestFor = (load: () => Promise<Blob>, title = "Facture FAC-1"): PdfPreviewRequest => Object.freeze({
  id: title, title, fileName: "facture-fac-1.pdf", load,
});

function PreviewHarness({ load }: { load: () => Promise<Blob> }) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [request, setRequest] = useState<PdfPreviewRequest | null>(null);
  return <>
    <button ref={trigger} onClick={() => setRequest(requestFor(load))}>Voir le PDF</button>
    <DocumentPdfPreview request={request} onClose={() => setRequest(null)} returnFocusRef={trigger} />
  </>;
}

it("annonce le chargement, expose un échec puis relance seulement à la demande", async () => {
  const user = userEvent.setup();
  const pending = deferred<Blob>();
  const load = vi.fn<() => Promise<Blob>>().mockReturnValueOnce(pending.promise).mockResolvedValueOnce(pdf());
  render(<DocumentPdfPreview request={requestFor(load)} onClose={() => {}} />);
  expect(screen.getByRole("status")).toHaveTextContent("Chargement du PDF");
  expect(screen.queryByRole("link", { name: "Télécharger le PDF" })).not.toBeInTheDocument();
  await act(async () => { pending.reject(new Error("Service indisponible")); });
  expect(await screen.findByRole("alert")).toHaveTextContent("Impossible de charger le PDF");
  expect(load).toHaveBeenCalledTimes(1);
  expect(createObjectURL).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Réessayer" }));
  expect(await screen.findByTitle("Aperçu PDF : Facture FAC-1")).toHaveAttribute("src", "blob:pdf-preview-1");
  expect(load).toHaveBeenCalledTimes(2);
});

it("affiche, télécharge et ouvre pour impression les mêmes octets sans nouvelle génération", async () => {
  const document = new Blob(["%PDF-1.7\nPDF conservé tel quel\n%%EOF"], { type: "Application/PDF; charset=binary" });
  const load = vi.fn<() => Promise<Blob>>().mockResolvedValue(document);
  render(<DocumentPdfPreview request={requestFor(load)} onClose={() => {}} />);
  const frame = await screen.findByTitle("Aperçu PDF : Facture FAC-1");
  const download = screen.getByRole("link", { name: "Télécharger le PDF" });
  const print = screen.getByRole("link", { name: "Ouvrir pour imprimer" });
  expect(frame).toHaveAttribute("src", "blob:pdf-preview-1");
  expect(frame).not.toHaveAttribute("srcdoc");
  expect(download).toHaveAttribute("href", "blob:pdf-preview-1");
  expect(download).toHaveAttribute("download", "facture-fac-1.pdf");
  expect(print).toHaveAttribute("href", "blob:pdf-preview-1");
  expect(print).toHaveAttribute("target", "_blank");
  expect(print.getAttribute("rel")?.split(/\s+/)).toContain("noopener");
  expect(createObjectURL).toHaveBeenCalledExactlyOnceWith(document);
  expect(load).toHaveBeenCalledTimes(1);
});

it.each<[string, Blob]>([
  ["HTML sous un type PDF", new Blob(["<html><body>Erreur</body></html>"], { type: "application/pdf" })],
  ["type HTML malgré un en-tête PDF", new Blob(["%PDF-1.7\n%%EOF"], { type: "text/html" })],
  ["type absent", new Blob(["%PDF-1.7\n%%EOF"])],
])("refuse %s avant de créer une URL ou un aperçu", async (_label, document) => {
  render(<DocumentPdfPreview request={requestFor(async () => document)} onClose={() => {}} />);
  expect(await screen.findByRole("alert")).toHaveTextContent("Impossible de charger le PDF");
  expect(screen.queryByTitle("Aperçu PDF : Facture FAC-1")).not.toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "Télécharger le PDF" })).not.toBeInTheDocument();
  expect(createObjectURL).not.toHaveBeenCalled();
});

it("ignore une résolution tardive après fermeture et rend le focus au bouton initiateur", async () => {
  const user = userEvent.setup();
  const pending = deferred<Blob>();
  render(<PreviewHarness load={() => pending.promise} />);
  const trigger = screen.getByRole("button", { name: "Voir le PDF" });
  await user.click(trigger);
  await user.click(screen.getByRole("button", { name: "Fermer la fenêtre" }));
  await waitFor(() => expect(trigger).toHaveFocus());
  await act(async () => { pending.resolve(pdf()); });
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(createObjectURL).not.toHaveBeenCalled();
  expect(revokeObjectURL).not.toHaveBeenCalled();
});

it("ignore l'ancien chargement si une autre requête le remplace", async () => {
  const pending = deferred<Blob>();
  const first = requestFor(() => pending.promise);
  const second = requestFor(async () => pdf("FAC-2"), "Facture FAC-2");
  const view = render(<DocumentPdfPreview request={first} onClose={() => {}} />);
  view.rerender(<DocumentPdfPreview request={second} onClose={() => {}} />);
  const frame = await screen.findByTitle("Aperçu PDF : Facture FAC-2");
  await act(async () => { pending.resolve(pdf()); });
  expect(frame).toHaveAttribute("src", "blob:pdf-preview-1");
  expect(screen.queryByTitle("Aperçu PDF : Facture FAC-1")).not.toBeInTheDocument();
  expect(createObjectURL).toHaveBeenCalledTimes(1);
});

it("révoque une seule fois l'URL de l'aperçu fermé, même au démontage suivant", async () => {
  const user = userEvent.setup();
  const view = render(<PreviewHarness load={async () => pdf()} />);
  await user.click(screen.getByRole("button", { name: "Voir le PDF" }));
  await screen.findByTitle("Aperçu PDF : Facture FAC-1");
  await user.click(screen.getByRole("button", { name: "Fermer la fenêtre" }));
  await waitFor(() => expect(revokeObjectURL).toHaveBeenCalledExactlyOnceWith("blob:pdf-preview-1"));
  view.unmount();
  expect(revokeObjectURL).toHaveBeenCalledTimes(1);
});

it("révoque l'ancienne URL au remplacement et la dernière au démontage", async () => {
  const first = requestFor(async () => pdf());
  const second = requestFor(async () => pdf("FAC-2"), "Facture FAC-2");
  const view = render(<DocumentPdfPreview request={first} onClose={() => {}} />);
  await screen.findByTitle("Aperçu PDF : Facture FAC-1");
  view.rerender(<DocumentPdfPreview request={second} onClose={() => {}} />);
  await screen.findByTitle("Aperçu PDF : Facture FAC-2");
  expect(revokeObjectURL).toHaveBeenCalledExactlyOnceWith("blob:pdf-preview-1");
  view.unmount();
  expect(revokeObjectURL.mock.calls).toEqual([["blob:pdf-preview-1"], ["blob:pdf-preview-2"]]);
});

it("ne crée aucune URL quand le composant est démonté avant la réponse", async () => {
  const pending = deferred<Blob>();
  const view = render(<DocumentPdfPreview request={requestFor(() => pending.promise)} onClose={() => {}} />);
  view.unmount();
  await act(async () => { pending.resolve(pdf()); });
  expect(createObjectURL).not.toHaveBeenCalled();
  expect(revokeObjectURL).not.toHaveBeenCalled();
});
