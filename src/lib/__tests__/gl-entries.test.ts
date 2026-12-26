import { describe, expect, it } from "vitest";
import { countedOnce, isPostableDraft, selectionCounted } from "@/lib/gl-entries";

const of = (...statuses: string[]) => statuses.map((status) => ({ status }));

describe("écritures du grand livre", () => {
  it("compte une fois un regroupement et ses origines, sans les annulées", () => {
    expect(countedOnce(of("posted", "consolidated", "consolidated", "pending", "cancelled"))).toEqual(of("posted", "pending"));
  });
  it("garde les origines quand elles sont seules choisies", () => {
    expect(selectionCounted(of("consolidated"))).toEqual(of("consolidated"));
    expect(selectionCounted(of("posted", "consolidated"))).toEqual(of("posted"));
  });
  it("ne comptabilise qu'un brouillon manuel, hors approbation en cours", () => {
    expect(isPostableDraft({ source: "manual", status: "draft", approval_status: null })).toBe(true);
    expect(isPostableDraft({ source: "manual", status: "draft", approval_status: "rejected" })).toBe(true);
    expect(isPostableDraft({ source: "manual", status: "draft", approval_status: "submitted" })).toBe(false);
    expect(isPostableDraft({ source: "ar_invoice", status: "draft", approval_status: null })).toBe(false);
  });
});
