// @vitest-environment jsdom
import React from "react";
import { it, expect, vi, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { TextDecoder, TextEncoder } from "node:util";
import Papa from "papaparse";
import DowntimePreview from "../DowntimePreview";
const gate = vi.hoisted(() => ({ active: false, permitted: false, stage: vi.fn() }));
vi.mock("@/components/PageShell", () => ({ PageShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));
vi.mock("@/hooks/use-tenant", () => ({ useTenantId: () => ({ data: "tenant-1" }) }));
vi.mock("@/hooks/use-my-access", () => ({ useMyAccess: () => ({ data: { permissions: gate.permitted ? ["downtime.import"] : [], roles: [] } }) }));
vi.mock("@/hooks/use-active-modules", () => ({ useActiveModules: () => ({ data: gate.active ? ["Downtime"] : [] }) }));
vi.mock("@/api/downtime", () => ({ stageSyntheticDowntimeBatch: (...args: unknown[]) => gate.stage(...args) }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); gate.active = false; gate.permitted = false; gate.stage.mockReset(); });
it("previews a file locally, reports headers and clears stale results on rejected selection", async () => {
  vi.stubGlobal("TextDecoder", TextDecoder);
  const fetch = vi.fn(); vi.stubGlobal("fetch", fetch);
  render(<MemoryRouter><DowntimePreview /></MemoryRouter>);
  const input = screen.getByLabelText(/Fichier CSV synthétique/);
  const file = new File(["foo\nbar"], "fixture.csv", { type: "text/csv" });
  Object.defineProperty(file, "arrayBuffer", { value: async () => new TextEncoder().encode("foo\nbar").buffer });
  fireEvent.change(input, { target: { files: [file] } });
  expect(await screen.findByText("Colonne absente : source_system")).toBeTruthy();
  fireEvent.change(input, { target: { files: [new File(["x"], "wrong.xlsx")] } });
  expect(screen.queryByText("Colonne absente : source_system")).toBeNull();
  expect(screen.getByRole("alert").textContent).toContain("CSV UTF-8");
  expect(fetch).not.toHaveBeenCalled();
});
it("stages an explicit synthetic batch only with module activation and import permission", async () => {
  gate.active = true; gate.permitted = true;
  gate.stage.mockResolvedValue({ tenant_id: "tenant-1", batch_id: "batch-1", received_count: 1, status: "PENDING_REVIEW" });
  vi.stubGlobal("TextDecoder", TextDecoder);
  vi.stubGlobal("crypto", { subtle: { digest: vi.fn().mockResolvedValue(new Uint8Array(32).buffer) } });
  const values = { source_system: "SYNTHETIC_SOURCE", source_event_id: "SYN-1", source_revision: "1",
    company_ref: "SYN-COMPANY-01", site_ref: "SYN-SITE-01", point_ref: "SYN-POINT-01", event_state: "STOPPED",
    event_start_local: "2026-01-15T23:50:00", event_end_local: "2026-01-16T00:20:00", timezone_iana: "Europe/Paris",
    utc_offset_start: "+01:00", utc_offset_end: "+01:00", recorded_at_utc: "2026-01-15T22:55:00Z", source_quality: "SYNTHETIC_VERIFIED" };
  const csv = Papa.unparse([values]);
  const file = new File([csv], "synthetic.csv", { type: "text/csv" });
  Object.defineProperty(file, "arrayBuffer", { value: async () => new TextEncoder().encode(csv).buffer });
  render(<MemoryRouter><DowntimePreview /></MemoryRouter>);
  fireEvent.change(screen.getByLabelText(/Fichier CSV synthétique/), { target: { files: [file] } });
  const button = await screen.findByRole("button", { name: "Enregistrer le lot pour revue" });
  fireEvent.click(button);
  expect(await screen.findByText(/Lot en attente de revue : batch-1/)).toBeTruthy();
  expect(gate.stage).toHaveBeenCalledWith("tenant-1", "0".repeat(64), expect.objectContaining({ rows: [expect.objectContaining({ line: 2 })] }));
});
it("keeps the batch from being staged while the server would refuse a row", async () => {
  gate.active = true; gate.permitted = true;
  vi.stubGlobal("TextDecoder", TextDecoder);
  const csv = Papa.unparse([{ source_system: "SYNTHETIC_SOURCE", source_event_id: "EVT-12", source_revision: "0",
    company_ref: "SYN-C", site_ref: "SYN-S", point_ref: "SYN-P", event_state: "STOPPED", event_start_local: "2026-01-15T23:50:00", event_end_local: "",
    timezone_iana: "Europe/Paris", utc_offset_start: "+01:00", utc_offset_end: "", recorded_at_utc: "2026-01-15T22:55:00Z", source_quality: "GOOD" }]);
  const file = new File([csv], "synthetic.csv", { type: "text/csv" });
  Object.defineProperty(file, "arrayBuffer", { value: async () => new TextEncoder().encode(csv).buffer });
  render(<MemoryRouter><DowntimePreview /></MemoryRouter>);
  fireEvent.change(screen.getByLabelText(/Fichier CSV synthétique/), { target: { files: [file] } });
  expect(await screen.findByRole("button", { name: "Enregistrer le lot pour revue" })).toBeDisabled();
  expect(screen.getByText(/Lignes refusées par le serveur : 1/)).toBeVisible();
});
