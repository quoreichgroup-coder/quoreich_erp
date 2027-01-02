import { describe, expect, it } from "vitest";
import { NO_TRACKING, trackingIssue } from "@/lib/stock-tracking";

const lots = [{ batch_id: "a", quantity: "10" }];

describe("lot et numéros de série d'une sortie", () => {
  it("laisse la base choisir quand rien n'est indiqué", () => {
    expect(trackingIssue(NO_TRACKING, 50, lots)).toBeNull();
  });
  it("refuse plus que le stock du lot choisi", () => {
    expect(trackingIssue({ batchId: "a", serials: [] }, 10, lots)).toBeNull();
    expect(trackingIssue({ batchId: "a", serials: [] }, 11, lots)).toEqual({ key: "err_batch", values: { available: 10 } });
  });
  it("veut autant de numéros que la quantité", () => {
    expect(trackingIssue({ batchId: "", serials: ["S1", "S2"] }, 2, [])).toBeNull();
    expect(trackingIssue({ batchId: "", serials: ["S1"] }, 2, [])).toEqual({ key: "err_serials", values: { chosen: 1, quantity: 2 } });
  });
});
