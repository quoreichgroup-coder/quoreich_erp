import { describe, expect, it } from "vitest";
import { employeeSavePayload } from "@/lib/hr-employee-payload";

const all = { canManageCompensation: true, canManageBankDetails: true };

describe("employeeSavePayload", () => {
  it("sends the salary when creating an employee", () => {
    expect(employeeSavePayload({ first_name: "Awa", base_salary: 300000 }, all)).toMatchObject({ base_salary: 300000 });
  });

  it("never sends the salary of an existing employee (it changes only by an approved movement)", () => {
    // The form shows the effective salary after an approved movement; sending it back was refused by the database.
    const payload = employeeSavePayload({ id: "e-1", first_name: "Amadou", base_salary: 1200000, bank_account: "BF042" }, all);
    expect(payload).not.toHaveProperty("base_salary");
    expect(payload).toMatchObject({ id: "e-1", bank_account: "BF042" });
  });

  it("drops fields the user has no right to change and server-set columns", () => {
    const payload = employeeSavePayload(
      { first_name: "Issa", base_salary: 1, bank_account: "X", payment_method: "cash", tenant_id: "t", created_at: "c", updated_at: "u" },
      { canManageCompensation: false, canManageBankDetails: false },
    );
    expect(payload).toEqual({ first_name: "Issa" });
  });
});
