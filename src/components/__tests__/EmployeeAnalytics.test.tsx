import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { EmployeeAnalytics } from "@/components/EmployeeAnalytics";

const mutate = vi.fn();
let axes: unknown[] = [];
vi.mock("@/hooks/use-analytics-setup", () => ({ useAnalyticsSetup: () => ({ data: { axes } }) }));
vi.mock("@/hooks/use-hr-data", () => ({
  useEmployeeAnalytics: () => ({ data: [{ axis_id: "a1", value_id: "v1" }], isPending: false }),
  useSetEmployeeAnalytics: () => ({ mutate, isPending: false }),
}));

const axis = (id: string, code: string, values: { id: string; code: string }[]) => ({
  id, code, name: `Axe ${code}`, active: true,
  values: values.map((v) => ({ ...v, name: v.code, active: true, validFrom: null, validTo: null, parentId: null })),
});

describe("EmployeeAnalytics", () => {
  beforeEach(() => { mutate.mockReset(); });

  it("renders nothing without an active axis", () => {
    axes = [];
    const { container } = render(<EmployeeAnalytics employeeId="e1" canEdit />);
    expect(container).toBeEmptyDOMElement();
  });

  it("saves the whole split when one axis changes", () => {
    axes = [axis("a1", "CC", [{ id: "v1", code: "PROD" }, { id: "v3", code: "ADM" }]), axis("a2", "PR", [{ id: "v2", code: "P1" }])];
    render(<EmployeeAnalytics employeeId="e1" canEdit />);
    expect(screen.getByRole("region", { name: "Ventilation analytique du salarié" })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Axe PR"), { target: { value: "v2" } });
    expect(mutate).toHaveBeenCalledWith({ employeeId: "e1", valueIds: ["v1", "v2"] });
  });

  it("is read-only without the right to edit employees", () => {
    axes = [axis("a1", "CC", [{ id: "v1", code: "PROD" }])];
    render(<EmployeeAnalytics employeeId="e1" canEdit={false} />);
    expect(screen.getByLabelText("Axe CC")).toBeDisabled();
  });
});
