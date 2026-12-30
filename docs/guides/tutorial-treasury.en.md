# Treasury and general ledger tutorial

French version: [tutoriel-tresorerie.md](tutoriel-tresorerie.md).

For the treasurer, the cashier and the accountant. The amounts are examples; no legal rate is proposed.
Equivalent automated journey: `tests/e2e/parcours/153-tresorerie-complete.spec.ts`.

## 1. Prepare the accounts

1. **Treasury → Master data → Add a treasury account**: a bank, a cash account or a mobile money account.
   Each has its own general ledger account. An account can be in a currency other than the company's.
2. **Treasury → Settings**: choose the account for matching differences, the one for cash shortages and the one for cash surpluses.

## 2. Record a transaction

**Transactions → Treasury transaction**: account, date, direction, then one or more offsetting accounts. Each line accepts a VAT code
and an analytic section. The amount is entered including VAT. The entry goes to the bank journal.

- A payment from a customer or to a supplier is not entered here: use the settlement or the advance, to clear the invoices.
- A payment that would make the cash account negative at its date is refused. **Settings → Cash** lets you allow it.

## 3. Transfer between two accounts

**Transfer between accounts**: accounts debited and credited, amount. **Add fees** records the commission in the same entry.
Between two currencies, enter the bank's two amounts. The difference with the rate goes to exchange loss or gain.

## 4. Reconcile the bank

1. **Control → Bank reconciliation → Import a statement** (Excel or CSV). The closing balance must equal the opening balance plus the lines.
2. Matching is automatic: on import, on each new transaction and with **Match automatically**.
   A line is matched on its own only if a single choice is possible. A transfer that settles several invoices counts as a single choice.
3. For a line still open:

| Case | Action |
|---|---|
| The transaction exists | **Match**: take the suggestion, or tick one or more transactions. |
| Several bank lines for one transaction | Tick the lines, then **Match together**. |
| Unknown fees | **Post**: offsetting account and VAT. A posting rule saves doing it again the following month. |
| Payment from a customer or to a supplier | **Post**, then settlement or advance. The screen opens pre-filled; the line then matches on its own. |

A difference under the tolerance is posted to the difference account. Above it, the line stays open.

4. **Compute as at** the date, then **Validate the reconciliation**. It is then frozen. **Reopen** works only for the latest one, with a reason and the dedicated right.

## 5. Count the cash

**Transactions → Cash counts → New cash count**: enter the number of notes and coins.
A difference needs a reason, then it is posted. The cash count report prints with the signatures of the cashier and the controller.
After the count, no earlier transaction can enter this cash account. A wrong count is cancelled with a reason.

## 6. Foreign currency accounts

**Control → Foreign currency accounts** shows the balance in currency, its book value and its value at the day's rate.
**Post the exchange difference** passes the difference to the general ledger.

## 7. Close the month

**Control → Period close** lists the points to settle: missing statement, unmatched lines or transactions, reconciliation
not validated, cash not counted. By default, it is a warning: the general ledger close then asks for a justification. **Settings → Month-end closing** lets you ignore, inform or block.
