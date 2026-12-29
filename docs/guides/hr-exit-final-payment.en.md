# Employee exit: acceptance test of the final payment

French version: [rh-sortie-dernier-paiement.md](rh-sortie-dernier-paiement.md).

This guide describes the existing technical journey. The software applies the rules entered by the company; it contains no legal scale and is not a legally validated final settlement. The rules, indemnities, untaken leave and exit documents must be determined and validated by the authorised persons.

## Prepare the data

- In HR settings → Reference data and movements, set up the exit type, the reason and the allowed statuses. The individual form shows these labels; no status value is imposed by the client.
- Check the leave requests and their balances. Since V326, the run's **Final settlement** panel calculates the pay in lieu of untaken leave and the severance pay from the company's validated exit rules (HR settings → Employee exits, [guide §8](user-guide-hr-payroll.en.md)). Do not confuse approved leave taken with a payment of remaining entitlements.
- Set up the applicable pay components (bonus, deduction, reimbursement) and their accounts. Reuse those already validated. The figures below are purely synthetic examples.

## Steps

1. Open the employee's HR movements; choose the exit and its reason, the effective date, the configured status and the exit date. The dates must match the agreement applied and the last paid day.
2. Have the movement approved by another person. The HR record is rebuilt at the consultation date; the history is kept.
3. Prepare the run for the period of presence. The employee who left remains eligible for that period. In the variables, choose the employee and the configured components, with a stable source reference linked to the exit. Submit the variables, then have them approved by another person.
4. Calculate the lines; check the proration, leave/time, the amounts and the entry preview. Any changed source requires a recalculation and a new pre-check before approval.
5. Have the run approved, then post it. Check the net due per employee and the detail of the components.
6. Create the payment batch according to the employee's payment method; have it approved. Confirm the payment, then check the balance due at the payment date and its reconciliation with the treasury entry.
7. Archive the supporting documents and the payslip. A payment already settled must not be created again; a later correction follows the adjustment process, without changing the posted payslip.

## Automated reference case

PayrollExitSettlementIT uses a synthetic company, zero social/tax rates and the month before the test: monthly salary = number of days in the month × 10,000; exit on the 16th, last day counted the 15th; prorated salary 150,000; test bonus 20,000; test deduction 3,000; expected net 167,000. Two days of leave taken before the exit are approved and use only their test balance. No legal indemnity or settlement of remaining leave is invented.

The test covers the refusals of self-approval and of calculation with pending variables, the payslip amounts, the balance of the posting and payment entries, the employee's balance brought to zero, the refusal of a second batch on a net already paid and the immutability of the posted line. Its result must be read in the audit follow-up; it replaces neither a browser acceptance test nor an approved business case.

## ERP references

Sage 300, Terminating Employment: https://help.sage300.com/en-us/2024/classic/Subsystems/UP/Content/Payroll/TerminatingEmployment.htm . SAP, Making Payments after Termination: https://help.sap.com/docs/ERP_HCM_SPV/a86dce4dbec04d0e8aa28a1c236f4520/4b3fe153a217424de10000000a174cb4.html . QERP adaptation: reuse the approved movements, the dated presence, the variables, the payments and the history. The national rules of the products referenced are not carried over.
