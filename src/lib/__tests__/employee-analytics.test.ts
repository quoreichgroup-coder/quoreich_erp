import { describe, expect, it } from "vitest";
import { replaceAxisValue } from "@/lib/employee-analytics";

describe("employee analytic split", () => {
  const rows = [{ axis_id: "a1", value_id: "v1" }, { axis_id: "a2", value_id: "v2" }];
  it("replaces the value of one axis and keeps the others", () => {
    expect(replaceAxisValue(rows, "a1", "v3")).toEqual(["v2", "v3"]);
  });
  it("removes the axis when the choice is emptied", () => {
    expect(replaceAxisValue(rows, "a2", "")).toEqual(["v1"]);
  });
  it("adds a first value on a new axis", () => {
    expect(replaceAxisValue([], "a1", "v1")).toEqual(["v1"]);
  });
});
