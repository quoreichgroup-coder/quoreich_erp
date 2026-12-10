import { describe, it, expect, vi } from "vitest";
import { exportTreasuryCloseReport, safeExportTreasuryCloseReport } from "./treasury-close-report";
import { exportToPDF } from "./pdf-export";
vi.mock("./pdf-export", () => ({ exportToPDF: vi.fn().mockResolvedValue(undefined) }));
import type { TreasuryCloseHistoryRow } from "@/hooks/use-treasury-close";

const row: TreasuryCloseHistoryRow = {
  id: "r1",
  period: "2025-04",
  status: "completed",
  total_balance: 1000,
  accounts_count: 2,
  reconciliations_count: 1,
  error_message: null,
  closed_by: "u1",
  closed_at: "2025-04-30T18:00:00Z",
  closed_by_name: "Tester",
};

describe("safeExportTreasuryCloseReport", () => {
  it("signale l'ancien total sans lui inventer une devise", async () => {
    await exportTreasuryCloseReport({ ...row, total_balance: 123456 });
    const report = vi.mocked(exportToPDF).mock.calls.at(-1)![0];
    expect(JSON.stringify(report.rows)).toMatch(/historique non vérifié/);
    expect(JSON.stringify(report.rows)).not.toContain("123456");
  });

  it("utilise la devise figée et conserve les centimes et les totaux distincts", async () => {
    await exportTreasuryCloseReport({ ...row, total_balance: 12.25, balance_currency: "EUR", balance_basis: "book_at_period_end", balance_as_of: "2025-04-30", currency_totals: { EUR: 12.25, XOF: 1000 } });
    const report = vi.mocked(exportToPDF).mock.calls.at(-1)![0];
    expect(JSON.stringify(report.rows)).toContain("12,25");
    expect(JSON.stringify(report.rows)).toContain("EUR");
    expect(JSON.stringify(report.rows)).toContain("XOF");
    expect(JSON.stringify(report.rows)).toContain("2025-04-30");
  });
  it("renvoie true et appelle l'impl quand la génération réussit", async () => {
    const impl = vi.fn();
    const onError = vi.fn();
    await expect(safeExportTreasuryCloseReport(row, onError, impl)).resolves.toBe(true);
    expect(impl).toHaveBeenCalledWith(row);
    expect(onError).not.toHaveBeenCalled();
  });

  it("attrape les erreurs, prévient via onError et ne propage rien", async () => {
    const onError = vi.fn();
    const impl = vi.fn(() => { throw new Error("jsPDF boom"); });
    await expect(safeExportTreasuryCloseReport(row, onError, impl)).resolves.toBe(false);
    await expect(safeExportTreasuryCloseReport(row, onError, impl)).resolves.toBe(false);
    expect(onError).toHaveBeenCalledTimes(2);
    expect(onError.mock.calls[0][0]).toBeInstanceOf(Error);
    expect((onError.mock.calls[0][0] as Error).message).toMatch(/jsPDF boom/);
  });

  it("normalise les valeurs jetées non-Error en Error", async () => {
    const onError = vi.fn();
    await safeExportTreasuryCloseReport(row, onError, () => { throw "string-failure"; });
    expect(onError.mock.calls[0][0]).toBeInstanceOf(Error);
    expect((onError.mock.calls[0][0] as Error).message).toBe("string-failure");
  });

  it("une promesse rejetée (jsPDF chargé à la demande) arrive aussi à onError, sans rejet non géré", async () => {
    const onError = vi.fn();
    const impl = vi.fn(() => Promise.reject(new Error("synthetic Blob failure")));
    await expect(safeExportTreasuryCloseReport(row, onError, impl)).resolves.toBe(false);
    expect(onError).toHaveBeenCalledTimes(1);
    expect((onError.mock.calls[0][0] as Error).message).toBe("synthetic Blob failure");
  });
});
