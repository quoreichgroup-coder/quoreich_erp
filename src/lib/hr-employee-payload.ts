/**
 * Body sent to `save_hr_employee` (cloud) or the HR API (on-prem).
 *
 * An existing employee's salary changes only through an approved, effective-dated HR movement. The form shows the
 * EFFECTIVE salary (movements applied), while `save_hr_employee` compares a submitted salary with the STORED one:
 * sending it back refused every save after a salary movement (bank details could no longer be entered). So the
 * salary is sent only at creation.
 */
export function employeeSavePayload(
  input: Record<string, unknown>,
  rights: { canManageCompensation: boolean; canManageBankDetails: boolean },
): Record<string, unknown> {
  const payload: Record<string, unknown> = { ...input };
  if (!rights.canManageCompensation || typeof payload.id === "string") delete payload.base_salary;
  if (!rights.canManageBankDetails) { delete payload.bank_account; delete payload.payment_method; }
  delete payload.tenant_id;
  delete payload.created_at;
  delete payload.updated_at;
  return payload;
}
