import { describe, expect, it } from "vitest";
import type { FiscalYear } from "@/lib/fiscal-calendar";
import { fiscalNotice } from "@/lib/fiscal-notice";

const year = (code: string, status: FiscalYear["status"] = "open"): FiscalYear =>
  ({ id: code, code, start_date: `${code}-01-01`, end_date: `${code}-12-31`, status });

describe("fiscalNotice", () => {
  it("ne dit rien sans exercice défini ni loin de la fin", () => {
    expect(fiscalNotice([], "2026-12-31")).toBeNull();
    expect(fiscalNotice([year("2026")], "2026-06-30")).toBeNull();
  });
  it("annonce la fin de l'exercice quand le suivant manque ou n'est pas ouvert", () => {
    expect(fiscalNotice([year("2026")], "2026-12-01")).toEqual({ kind: "ending", code: "2026", end: "2026-12-31", days: 30, next: "missing" });
    expect(fiscalNotice([year("2026"), year("2027", "not_open")], "2026-12-31")).toMatchObject({ days: 0, next: "not_open" });
    expect(fiscalNotice([year("2026"), year("2027")], "2026-12-31")).toBeNull();
  });
  it("signale le blocage quand aucun exercice ne couvre le jour, ou qu'il n'est pas ouvert", () => {
    expect(fiscalNotice([year("2026")], "2027-01-02")).toEqual({ kind: "none_today" });
    expect(fiscalNotice([year("2027", "not_open")], "2027-01-02")).toEqual({ kind: "not_open", code: "2027" });
  });
});
