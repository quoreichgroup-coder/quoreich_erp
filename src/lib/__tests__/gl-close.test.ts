import { describe, expect, it } from "vitest";
import { closeReadiness, defaultClosePeriod, pendingJustification, type CloseCheck, type CloseEvidence } from "@/lib/gl-close";

const check = (code: string, status: CloseCheck["status"], blocking = false): CloseCheck =>
  ({ seq: 1, code, label: code, status, blocking, issues: status === "pass" ? 0 : 1, detail: "" });
const ev = (id: string, kind: CloseEvidence["kind"], at: string, justification_id: string | null = null): CloseEvidence =>
  ({ id, period: "2043-01", kind, checklist: [], justification: kind === "justification" ? "motif" : null, justification_id, created_by: null, created_at: at });

describe("gl-close", () => {
  it("propose le mois précédent, y compris en janvier", () => {
    expect(defaultClosePeriod(new Date(2043, 0, 15))).toBe("2042-12");
    expect(defaultClosePeriod(new Date(2043, 6, 1))).toBe("2043-06");
  });

  it("une anomalie bloquante empêche la clôture même justifiée", () => {
    const r = closeReadiness([check("DRAFTS", "fail", true)], [ev("j", "justification", "2043-02-01")], true);
    expect(r.canClose).toBe(false);
    expect(r.blocking.map((c) => c.code)).toEqual(["DRAFTS"]);
  });

  it("une exception doit être justifiée quand le paramètre est actif, pas sinon", () => {
    const checks = [check("ANOMALIES", "warning")];
    expect(closeReadiness(checks, [], true).canClose).toBe(false);
    expect(closeReadiness(checks, [ev("j", "justification", "2043-02-01")], true).canClose).toBe(true);
    expect(closeReadiness(checks, [], false).canClose).toBe(true);
  });

  it("une justification consommée par une clôture ne sert plus", () => {
    const used = [ev("j", "justification", "2043-02-01"), ev("c", "closing", "2043-02-02", "j")];
    expect(pendingJustification(used)).toBeNull();
    expect(pendingJustification([...used, ev("k", "justification", "2043-02-03")])?.id).toBe("k");
  });
});
