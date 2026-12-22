import { describe, expect, it } from "vitest";
import Papa from "papaparse";
import { buildDowntimeReviewCsv, previewDowntimeCsv, resolveSyntheticReferences } from "../downtime-preview";

const row = { source_system: "SYNTHETIC_SOURCE", source_event_id: "SYN-1", source_revision: "1", company_ref: "SYN-C", site_ref: "SYN-S", point_ref: "SYN-P", event_state: "STOPPED", event_start_local: "2026-01-15T23:50:00", event_end_local: "2026-01-16T00:20:00", timezone_iana: "Europe/Paris", utc_offset_start: "+01:00", utc_offset_end: "+01:00", recorded_at_utc: "2026-01-15T22:55:00Z", source_quality: "SYNTHETIC_VERIFIED" };
const parse = (rows: Record<string, string>[]) => previewDowntimeCsv(Papa.unparse(rows));
describe("F024 local preview", () => {
  it("retains quoted commas and multiline values with physical source lines", () => {
    const csv = Papa.unparse([{ ...row, note: 'a,"b"\nc' }, { ...row, source_event_id: "SYN-2", note: "" }]);
    const result = previewDowntimeCsv(csv);
    expect(result.rows[0].values.note).toBe('a,"b"\nc');
    expect(result.rows.map(r => r.line)).toEqual([2, 4]);
  });
  it("preserves open UNKNOWN without assigning a duration", () => {
    const result = parse([{ ...row, event_state: "UNKNOWN", event_end_local: "", utc_offset_end: "" }]);
    expect(result.rows[0].end).toBeUndefined();
    expect(result.rows[0].issues).toEqual([]);
  });
  it("resolves only exact references in the local synthetic fixture catalog", () => {
    const result = parse([{ ...row, company_ref: "SYN-COMPANY-01", site_ref: "SYN-SITE-01", point_ref: "SYN-POINT-01", equipment_ref: "SYN-EQUIP-01", reason_code: "SYN-UNLISTED" }]).rows[0];
    expect(result.referenceChecks).toEqual(expect.arrayContaining([
      expect.objectContaining({ field: "site_ref", status: "MATCHED_FIXTURE", fixtureId: "fixture-site-01" }),
      expect.objectContaining({ field: "equipment_ref", status: "MATCHED_FIXTURE", fixtureId: "fixture-equipment-01" }),
      expect.objectContaining({ field: "reason_code", status: "UNRESOLVED", fixtureId: null }),
    ]));
    expect(resolveSyntheticReferences({ point_ref: "syn-point-01" })[0].status).toBe("UNRESOLVED");
  });
  it("exports a local report that labels unresolved and preview-only rows without implying import", () => {
    const preview = parse([
      { ...row, company_ref: "SYN-COMPANY-01", site_ref: "SYN-SITE-01", point_ref: "SYN-POINT-01" },
      { ...row, source_event_id: "SYN-2", company_ref: "SYN-OTHER", site_ref: "SYN-SITE-01", point_ref: "SYN-POINT-01" },
    ]);
    const csv = buildDowntimeReviewCsv(preview);
    const report = Papa.parse<Record<string, string>>(csv.replace(/^\uFEFF/, ""), { header: true, delimiter: ";" }).data;
    expect(report[0].preview_status).toBe("SYNTHETIC_PREVIEW_ONLY");
    expect(report[0].source_source_event_id).toBe("SYN-1");
    expect(report[0].source_elapsed_seconds_unqualified).toBe("1800");
    expect(report[1].preview_status).toBe("REFERENCE_REVIEW");
    expect(report[1].reference_results).toContain("company_ref=SYN-OTHER->UNRESOLVED");
    expect(csv).not.toContain("IMPORTED");
  });
  it("does not manufacture an elapsed duration for open intervals", () => {
    const preview = parse([{ ...row, event_end_local: "", utc_offset_end: "" }]);
    const report = Papa.parse<Record<string, string>>(buildDowntimeReviewCsv(preview).replace(/^\uFEFF/, ""), { header: true, delimiter: ";" }).data;
    expect(report[0].source_elapsed_seconds_unqualified).toBe("");
  });
  it("distinguishes identical repeats and conflicts, flagging both conflicting rows", () => {
    expect(parse([row, row]).rows[1].duplicate).toBe(true);
    const conflict = parse([row, { ...row, event_state: "RUNNING" }]);
    expect(conflict.rows.every(r => r.issues.some(e => e.includes("Conflit")))).toBe(true);
  });
  it("flags overlaps but not adjacent half-open intervals", () => {
    expect(parse([row, { ...row, source_event_id: "SYN-2", event_start_local: "2026-01-16T00:10:00" }]).rows[0].issues.join()).toContain("Chevauchement");
    expect(parse([row, { ...row, source_event_id: "SYN-2", event_start_local: "2026-01-16T00:20:00", event_end_local: "2026-01-16T00:30:00" }]).rows[0].issues).toEqual([]);
  });
  it("rejects normalized invalid calendar dates, nonexistent DST times and wrong offsets", () => {
    for (const start of ["2026-02-30T12:00:00", "2026-03-29T02:30:00"]) expect(parse([{ ...row, event_start_local: start }]).rows[0].issues.join()).toContain("Début");
    expect(parse([{ ...row, utc_offset_start: "+02:00" }]).rows[0].issues.join()).toContain("Début");
  });
  it("reports missing headers, malformed CSV and invalid source", () => {
    expect(previewDowntimeCsv('foo\n"unterminated').errors.length).toBeGreaterThan(0);
    expect(parse([{ ...row, source_system: "LIVE" }]).rows[0].issues.join()).toContain("synthétique");
  });
  it("checks the source recording time and a supplied reason version", () => {
    const result = parse([{ ...row, recorded_at_utc: "2026-02-30T22:55:00Z", reason_code: "SYN-REASON-01", reason_version: "" }]);
    expect(result.rows[0].issues.join()).toContain("Horodatage source UTC invalide");
    expect(result.rows[0].issues.join()).toContain("Version du motif requise");
    expect(parse([{ ...row, source_quality: "" }]).rows[0].issues.join()).toContain("source_quality");
    expect(parse([{ ...row, recorded_at_utc: "2026-01-15T22:55:00.123+00:00" }]).rows[0].issues).toEqual([]);
  });
  it("refuses locally what the server refuses, and leaves overlaps to the review", () => {
    for (const bad of [{ source_event_id: "EVT-12" }, { source_revision: "0" }, { reason_code: "PANNE", reason_version: "1" }]) expect(parse([{ ...row, ...bad }]).rows[0].blocked).toBe(true);
    const overlap = parse([row, { ...row, source_event_id: "SYN-2" }]).rows[0];
    expect(overlap.issues.join()).toContain("Chevauchement");
    expect(overlap.blocked).toBe(false);
  });
  it("writes the report with the French Excel separator", () => {
    expect(buildDowntimeReviewCsv(parse([row])).split("\r\n")[0]).toContain("source_line;preview_status;");
  });
  it("bounds the preview without claiming complete input", () => {
    const r = parse(Array.from({ length: 1001 }, (_, i) => ({ ...row, source_event_id: `SYN-${i}` })));
    expect(r.rows).toHaveLength(1000);
    expect(r.errors.join()).toContain("incomplet");
  });
});
