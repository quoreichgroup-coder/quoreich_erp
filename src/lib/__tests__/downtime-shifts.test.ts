import { describe, expect, it } from "vitest";
import { i18n } from "@/i18n";
import { shiftDocument, statusText, todoText, type ShiftDetail, type ShiftRow, type ShiftSheet } from "../downtime-shifts";

const t = i18n.getFixedT("fr", "downtime");
const measures = { opening: 600, scheduled: 0, flow: 0, minor: 0, unscheduled: 60, unknown: 0, required: 600, retained: 60, coverage: 100, availability: 90, availability_low: 90, availability_high: 90, status: "ok" as const };
const sheet: ShiftSheet = { line_code: "L1", line_name: "Broyage", site_code: "S1", shift_code: "N", shift_name: "Nuit", day: "2026-03-02", from: "2026-03-02T18:00", until: "2026-03-03T06:00", ended: true,
  breaks: [{ start: "00:00", end: "01:00" }], totals: measures, points: [], stops_total: 1, stopped: 60, to_qualify: 0, seen: "x", notes: "Consignes de la révision 1", submitted_name: "Issa", approved_name: "Awa", acknowledged_name: null,
  stops: [{ id: "a", number: "ARR-1", status: "CLOSED", point_code: "P1", started: "2026-03-02T17:30", ended: "2026-03-02T19:00", minutes: 60, observation: null, notice_number: null, carried_in: true, carried_out: false,
    parts: [{ from: "2026-03-02T18:00", until: "2026-03-02T19:00", reason_code: null, reason_name: null, time_element: "unscheduled", note: null }] }] };
const detail: ShiftDetail = { tenant_id: "t", line_id: "l", day: "2026-03-02", shift_id: "s", sheet, shown_revision: 1, blockers: [], same_submitter: false, history: [],
  revisions: [{ revision: 1, approved_name: "Awa", approved_at: "2026-03-03T07:00" }],
  record: { id: "r", status: "RETURNED", version: 5, revision: 1, notes: "Nouvelles consignes", return_reason: "x", submitted_name: "Moussa", submitted_at: "2026-03-04T08:00", acknowledged_name: "Fatou", acknowledged_at: "2026-03-04T09:00", ack_note: null, approved_name: null, approved_at: null } };

describe("relevé de quart", () => {
  it("imprime une ancienne révision avec ses propres signatures et consignes, sans filigrane", () => {
    const paper = shiftDocument(detail, sheet, t);
    const header = Object.fromEntries(paper.header);
    expect(paper.draft).toBe(false);
    expect(paper.notes).toBe("Consignes pour l'équipe suivante\nConsignes de la révision 1");
    expect(header["Statut"]).toBe("Approuvé · Révision 1");
    expect(header["Soumis par"]).toBe("Issa");
    expect(header["Reçu par"]).toBe("—");
    expect(header["Approuvé par"]).toContain("Awa");
    expect(paper.rows[0].at(-1)).toBe("À qualifier · commencé avant");
    expect(paper.footer.at(-1)![0]).toBe("Disponibilité des points");
  });
  it("marque comme brouillon un quart qui n'est pas approuvé", () => {
    const paper = shiftDocument({ ...detail, shown_revision: null }, sheet, t);
    expect(paper.draft).toBe(true);
    expect(paper.notes).toContain("Nouvelles consignes");
    expect(Object.fromEntries(paper.header)["Approuvé par"]).toBe("—");
  });
  it("dit ce qui reste à faire, et rien pour un quart approuvé", () => {
    const row = { status: "OPEN", ended: true, open: 1, to_qualify: 2, unknown: 45 } as ShiftRow;
    expect(todoText(row, t)).toBe("Arrêts ouverts : 1 · À qualifier : 2 · Sans preuve : 45 min");
    expect(todoText({ ...row, status: "APPROVED" }, t)).toBe("");
    expect(statusText(row, t)).toBe("À soumettre");
    expect(statusText({ ...row, ended: false }, t)).toBe("En cours");
  });
});
